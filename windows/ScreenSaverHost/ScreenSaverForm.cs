using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace JCosmos.ScreenSaver;

/// <summary>
/// Fullscreen Topmost Screen Saver Host Form:
/// - Primary Monitor: Hardware-accelerated WebView2 rendering J-Cosmos pure Screen Saver Edition
///   (immediately starts Auto-Roam, center XL Champagne Gold clock synced to Windows 12/24h locale).
/// - Secondary Monitors: Lightweight obsidian cosmic veil (#020309) to preserve GPU & VRAM budget
///   on integrated GPUs (e.g., Intel UHD Graphics 630) and laptops in multi-monitor setups!
/// - Does NOT block Windows display sleep or lock screen policies.
/// </summary>
internal sealed class ScreenSaverForm : Form
{
    private const string VIRTUAL_HOST = "jcosmos.local";

    [DllImport("user32.dll")]
    private static extern int ShowCursor(bool bShow);

    private readonly string? _assetsDir;
    private readonly bool _isPrimary;
    private readonly Action _requestGlobalExit;
    private WebView2? _webView;
    private bool _cursorHiddenLocally;

    public ScreenSaverForm(Screen targetScreen, string? assetsDir, bool isPrimary, Action requestGlobalExit)
    {
        _assetsDir = assetsDir;
        _isPrimary = isPrimary;
        _requestGlobalExit = requestGlobalExit;

        Text = "J-Cosmos Screen Saver";
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        Bounds = targetScreen.Bounds;
        BackColor = Color.FromArgb(2, 3, 9);
        TopMost = true;
        ShowInTaskbar = false;

        if (_isPrimary && _assetsDir != null)
        {
            _webView = new WebView2
            {
                Dock = DockStyle.Fill,
                DefaultBackgroundColor = Color.FromArgb(2, 3, 9),
            };
            Controls.Add(_webView);
            Load += async (_, _) => await InitializePrimaryWebViewAsync();
        }

        Shown += (_, _) =>
        {
            if (!_cursorHiddenLocally)
            {
                ShowCursor(false);
                _cursorHiddenLocally = true;
            }
            Activate();
        };

        FormClosing += (_, _) => Cleanup();
    }

    private async Task InitializePrimaryWebViewAsync()
    {
        if (_webView == null || _assetsDir == null) return;
        try
        {
            string ver = CoreWebView2Environment.GetAvailableBrowserVersionString();
            if (string.IsNullOrWhiteSpace(ver))
            {
                _requestGlobalExit();
                return;
            }

            string userDataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "J-Cosmos",
                "WebView2ScreenSaver"
            );
            Directory.CreateDirectory(userDataDir);

            var options = new CoreWebView2EnvironmentOptions(
                "--ignore-gpu-blocklist --enable-webgl --disable-background-timer-throttling"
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

            // Detect real Windows 12h/24h clock format & regional locale from OS CultureInfo!
            var culture = CultureInfo.CurrentCulture;
            bool is24h = culture.DateTimeFormat.ShortTimePattern.Contains('H');
            string locale = string.IsNullOrWhiteSpace(culture.Name) ? "zh-TW" : culture.Name;
            string nativeConfigJson = JsonSerializer.Serialize(new { format24h = is24h, locale });
            await core.AddScriptToExecuteOnDocumentCreatedAsync(
                $"window.__JCOSMOS_NATIVE__ = {nativeConfigJson};" +
                "document.addEventListener('DOMContentLoaded',()=>{" +
                "const s=document.createElement('style');" +
                "s.textContent='*,html,body,canvas{cursor:none!important;}';" +
                "document.head.appendChild(s);});"
            );

            core.SetVirtualHostNameToFolderMapping(
                VIRTUAL_HOST,
                _assetsDir,
                CoreWebView2HostResourceAccessKind.Allow
            );

            core.NavigationStarting += (_, args) =>
            {
                if (!args.Uri.StartsWith($"https://{VIRTUAL_HOST}/", StringComparison.OrdinalIgnoreCase))
                {
                    args.Cancel = true;
                }
            };

            string entryPage = File.Exists(Path.Combine(_assetsDir, "screensaver.html"))
                ? "screensaver.html"
                : "index.html";
            core.Navigate($"https://{VIRTUAL_HOST}/{entryPage}");
        }
        catch
        {
            _requestGlobalExit();
        }
    }

    public void Cleanup()
    {
        if (_cursorHiddenLocally)
        {
            ShowCursor(true);
            _cursorHiddenLocally = false;
        }
        try
        {
            _webView?.Dispose();
            _webView = null;
        }
        catch { }
    }
}

/// <summary>
/// Manages all monitor screensaver forms and the global low-level input hook as a single clean lifecycle.
/// </summary>
internal sealed class ScreenSaverAppContext : ApplicationContext
{
    private readonly List<ScreenSaverForm> _forms = new();
    private readonly InputExitHook _inputHook;
    private bool _exiting;

    public ScreenSaverAppContext(string assetsDir)
    {
        _inputHook = new InputExitHook(RequestExit);
        SystemEvents.SessionSwitch += OnSessionSwitch;

        var screens = Screen.AllScreens;
        foreach (var screen in screens)
        {
            var form = new ScreenSaverForm(
                screen,
                screen.Primary ? assetsDir : null,
                screen.Primary,
                RequestExit
            );
            _forms.Add(form);
            form.Show();
        }
    }

    private void OnSessionSwitch(object? sender, SessionSwitchEventArgs e)
    {
        // Release GPU & exit cleanly when Windows locks the workstation
        if (e.Reason == SessionSwitchReason.SessionLock)
        {
            RequestExit();
        }
    }

    public void RequestExit()
    {
        if (_exiting) return;
        _exiting = true;

        void Shutdown()
        {
            try { SystemEvents.SessionSwitch -= OnSessionSwitch; } catch { }
            _inputHook.Dispose();
            foreach (var f in _forms)
            {
                try
                {
                    f.Cleanup();
                    f.Close();
                    f.Dispose();
                }
                catch { }
            }
            _forms.Clear();
            ExitThread();
        }

        if (_forms.Count > 0 && _forms[0].IsHandleCreated && _forms[0].InvokeRequired)
        {
            try { _forms[0].BeginInvoke((Action)Shutdown); } catch { Shutdown(); }
        }
        else
        {
            Shutdown();
        }
    }
}
