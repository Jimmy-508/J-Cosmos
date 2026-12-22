using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace JCosmos.ScreenSaver;

/// <summary>
/// Clean, minimal native Windows information dialog for `/c` (Screen Saver Settings -> Settings button):
/// Intentionally keeps Screen Saver Edition pure and clutter-free without extra configuration dials.
/// </summary>
internal sealed class ConfigDialog : Form
{
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    public ConfigDialog(string? desktopExePath)
    {
        Text = "J-Cosmos 螢幕保護程式";
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        MinimizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(10, 14, 24);
        ForeColor = Color.FromArgb(236, 232, 224);
        ClientSize = new Size(496, 384);
        Font = new Font("Microsoft JhengHei UI", 9.5f);

        try
        {
            string exePath = Environment.ProcessPath ?? Application.ExecutablePath;
            Icon = Icon.ExtractAssociatedIcon(exePath);
        }
        catch { }

        var pic = new PictureBox
        {
            Location = new Point(24, 24),
            Size = new Size(76, 76),
            SizeMode = PictureBoxSizeMode.Zoom,
            BackColor = Color.Transparent,
        };
        try
        {
            using var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("JCosmos.ScreenSaver.icon256.png");
            if (s != null) pic.Image = Image.FromStream(s);
        }
        catch { }
        Controls.Add(pic);

        Controls.Add(new Label
        {
            Text = "J-Cosmos 螢幕保護程式",
            Font = new Font("Segoe UI", 14.5f, FontStyle.Regular),
            ForeColor = Color.FromArgb(234, 216, 184),
            Location = new Point(116, 24),
            AutoSize = true,
        });

        Controls.Add(new Label
        {
            Text = "版本 2.0.0 · 100% 離線即時 3D 宇宙沉浸式動態螢保",
            Font = new Font("Segoe UI", 9f),
            ForeColor = Color.FromArgb(172, 184, 204),
            Location = new Point(118, 56),
            AutoSize = true,
        });

        Controls.Add(new Label
        {
            Text = "© Designed by Jimmy Lin",
            Font = new Font("Georgia", 9f, FontStyle.Italic),
            ForeColor = Color.FromArgb(204, 192, 168),
            Location = new Point(118, 78),
            AutoSize = true,
        });

        Controls.Add(new Label
        {
            Text =
                "本螢幕保護程式採純粹沉浸式預設，啟動後即刻進入宇宙自動漫遊：\n" +
                "• 畫面中央 XL 香檳金精品時鐘（跟隨 Windows 12／24 小時制與地區日期）\n" +
                "• 真實天文時間 1× · 極致畫質 · 自動 FPS（依硬體負載平衡 60 / 30 FPS）\n" +
                "• 內建每 90 秒 OLED 防螢幕烙印微幅位移與自然流星效果\n" +
                "• 多螢幕模式：主螢幕 3D 宇宙渲染，副螢幕深黑護眼幕以節省 GPU 資源\n" +
                "• 完全配合 Windows 原生螢幕休眠與安全鎖定機制",
            Location = new Point(24, 116),
            Size = new Size(448, 196),
            ForeColor = Color.FromArgb(212, 220, 232),
        });

        if (!string.IsNullOrWhiteSpace(desktopExePath) && File.Exists(desktopExePath))
        {
            var btnDesktop = new Button
            {
                Text = "開啟完整桌面探索版",
                Location = new Point(24, 330),
                Size = new Size(176, 34),
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(26, 34, 52),
                ForeColor = Color.FromArgb(234, 216, 184),
            };
            btnDesktop.FlatAppearance.BorderColor = Color.FromArgb(90, 82, 68);
            btnDesktop.Click += (_, _) =>
            {
                try { Process.Start(new ProcessStartInfo(desktopExePath) { UseShellExecute = true }); } catch { }
                Close();
            };
            Controls.Add(btnDesktop);
        }

        var btnOk = new Button
        {
            Text = "確定",
            DialogResult = DialogResult.OK,
            Location = new Point(376, 330),
            Size = new Size(96, 34),
            FlatStyle = FlatStyle.Flat,
            BackColor = Color.FromArgb(46, 56, 78),
            ForeColor = Color.White,
        };
        btnOk.FlatAppearance.BorderColor = Color.FromArgb(110, 124, 148);
        Controls.Add(btnOk);
        AcceptButton = btnOk;
        CancelButton = btnOk;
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
}
