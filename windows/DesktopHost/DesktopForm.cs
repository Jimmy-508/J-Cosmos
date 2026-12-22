using System;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace JCosmos.Desktop;

internal sealed class DesktopForm : Form
{
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
    private const string VIRTUAL_HOST = "jcosmos.local";

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    private readonly string _assetsDir;
    private readonly WebView2 _webView;
    private bool _isFullscreen;
    private FormWindowState _prevWindowState = FormWindowState.Normal;
    private FormBorderStyle _prevBorderStyle = FormBorderStyle.Sizable;
    private Rectangle _prevBounds;

    public DesktopForm(string assetsDir)
    {
        _assetsDir = assetsDir;

        Text = "J-Cosmos";
        BackColor = Color.FromArgb(2, 3, 9);
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(800, 520);
        ClientSize = new Size(1366, 820);
        KeyPreview = true;

        try
        {
            string exePath = Environment.ProcessPath ?? Application.ExecutablePath;
            Icon = Icon.ExtractAssociatedIcon(exePath);
        }
        catch { }

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = Color.FromArgb(2, 3, 9),
        };
        Controls.Add(_webView);

        Load += async (_, _) => await InitializeWebViewAsync();
        KeyDown += OnFormKeyDown;
        FormClosing += OnFormClosing;
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        try
        {
            int dark = 1;
            DwmSetWindowAttribute(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));
        }
        catch { }
    }

    private async Task InitializeWebViewAsync()
    {
        try
        {
            // Verify WebView2 Runtime availability before creating environment
            string version = CoreWebView2Environment.GetAvailableBrowserVersionString();
            if (string.IsNullOrWhiteSpace(version))
            {
                ShowMissingWebView2Dialog();
                Close();
                return;
            }

            string userDataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "J-Cosmos",
                "WebView2Desktop"
            );
            Directory.CreateDirectory(userDataDir);

            // Preserve GPU hardware acceleration & WebGL2 stability on Intel UHD Graphics 630 & laptops
            var options = new CoreWebView2EnvironmentOptions(
                "--ignore-gpu-blocklist --enable-webgl --disable-background-timer-throttling --autoplay-policy=no-user-gesture-required"
            );
            var env = await CoreWebView2Environment.CreateAsync(null, userDataDir, options);
            await _webView.EnsureCoreWebView2Async(env);

            var core = _webView.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.IsBuiltInErrorPageEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;

            // Map 100% local offline bundle to https://jcosmos.local/ (zero ports, zero network required!)
            core.SetVirtualHostNameToFolderMapping(
                VIRTUAL_HOST,
                _assetsDir,
                CoreWebView2HostResourceAccessKind.Allow
            );

            // Restrict navigation strictly to local offline origin
            core.NavigationStarting += (_, args) =>
            {
                if (!args.Uri.StartsWith($"https://{VIRTUAL_HOST}/", StringComparison.OrdinalIgnoreCase))
                {
                    args.Cancel = true;
                }
            };

            core.WebMessageReceived += (_, args) =>
            {
                try
                {
                    using var doc = JsonDocument.Parse(args.WebMessageAsJson);
                    if (doc.RootElement.TryGetProperty("type", out var t) && t.GetString() == "toggle-fullscreen")
                    {
                        BeginInvoke(ToggleFullscreen);
                    }
                }
                catch { }
            };

            // Forward F11 / Alt+Enter / Esc from WebView2 cleanly to native window controls
            _webView.KeyDown += OnFormKeyDown;

            core.Navigate($"https://{VIRTUAL_HOST}/index.html");
        }
        catch (WebView2RuntimeNotFoundException)
        {
            ShowMissingWebView2Dialog();
            Close();
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                $"J-Cosmos 啟動初始化失敗：\n{ex.Message}",
                "J-Cosmos 錯誤",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error
            );
            Close();
        }
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        if (keyData == Keys.F11 || keyData == (Keys.Alt | Keys.Enter))
        {
            ToggleFullscreen();
            return true;
        }
        if (keyData == Keys.Escape && _isFullscreen)
        {
            ExitFullscreen();
            return true;
        }
        return base.ProcessCmdKey(ref msg, keyData);
    }

    private void OnFormKeyDown(object? sender, KeyEventArgs e)
    {
        if (e.KeyCode == Keys.F11 || (e.Alt && e.KeyCode == Keys.Enter))
        {
            e.Handled = true;
            ToggleFullscreen();
        }
        else if (e.KeyCode == Keys.Escape && _isFullscreen)
        {
            e.Handled = true;
            ExitFullscreen();
        }
    }

    private void ToggleFullscreen()
    {
        if (_isFullscreen) ExitFullscreen();
        else EnterFullscreen();
    }

    private void EnterFullscreen()
    {
        if (_isFullscreen) return;
        _prevWindowState = WindowState;
        _prevBorderStyle = FormBorderStyle;
        _prevBounds = Bounds;

        SuspendLayout();
        FormBorderStyle = FormBorderStyle.None;
        WindowState = FormWindowState.Normal;
        Bounds = Screen.FromControl(this).Bounds;
        _isFullscreen = true;
        ResumeLayout();
        SyncFullscreenStateToWeb();
    }

    private void ExitFullscreen()
    {
        if (!_isFullscreen) return;
        SuspendLayout();
        FormBorderStyle = _prevBorderStyle;
        WindowState = _prevWindowState;
        if (_prevWindowState == FormWindowState.Normal)
        {
            Bounds = _prevBounds;
        }
        _isFullscreen = false;
        ResumeLayout();
        SyncFullscreenStateToWeb();
    }

    private void SyncFullscreenStateToWeb()
    {
        try
        {
            if (_webView.CoreWebView2 != null)
            {
                string js = $"window.dispatchEvent(new CustomEvent('jcosmos-native-fullscreen', {{ detail: {{ fullscreen: {(_isFullscreen ? "true" : "false")} }} }}));";
                _ = _webView.CoreWebView2.ExecuteScriptAsync(js);
            }
        }
        catch { }
    }

    private static void ShowMissingWebView2Dialog()
    {
        MessageBox.Show(
            "此電腦尚未安裝 Microsoft Edge WebView2 執行階段，J-Cosmos 需要 WebView2 以進行硬體加速 3D 渲染。\n\n" +
            "請從微軟官方網站下載「Evergreen Standalone Installer (x64)」離線安裝包安裝後再啟動 J-Cosmos：\n" +
            "https://developer.microsoft.com/zh-tw/microsoft-edge/webview2/",
            "J-Cosmos — 缺少 WebView2 執行階段",
            MessageBoxButtons.OK,
            MessageBoxIcon.Warning
        );
    }

    private void OnFormClosing(object? sender, FormClosingEventArgs e)
    {
        try
        {
            _webView.Dispose();
        }
        catch { }
    }
}
