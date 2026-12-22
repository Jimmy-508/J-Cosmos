using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace JCosmos.ScreenSaver;

/// <summary>
/// Native Win32 Child Preview Window for Windows Screen Saver Settings (`/p HWND`):
/// Attaches cleanly inside the Control Panel mini-monitor preview box, renders J-Cosmos's
/// Earth Orbital Sunrise preview artwork with smooth live clock overlay, and exits immediately
/// when Windows destroys the preview parent HWND.
/// </summary>
internal sealed class PreviewForm : Form
{
    private const int GWL_STYLE = -16;
    private const int WS_CHILD = 0x40000000;

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")]
    private static extern IntPtr SetParent(IntPtr hWndChild, IntPtr hWndNewParent);

    [DllImport("user32.dll")]
    private static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

    [DllImport("user32.dll")]
    private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll")]
    private static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    private static extern bool IsWindow(IntPtr hWnd);

    private readonly IntPtr _previewParentHwnd;
    private readonly System.Windows.Forms.Timer _watchTimer;
    private readonly Image? _previewImg;

    public PreviewForm(IntPtr previewParentHwnd)
    {
        _previewParentHwnd = previewParentHwnd;

        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        BackColor = Color.FromArgb(2, 3, 9);
        DoubleBuffered = true;

        try
        {
            using var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("JCosmos.ScreenSaver.icon256.png");
            if (s != null) _previewImg = Image.FromStream(s);
        }
        catch { }

        _watchTimer = new System.Windows.Forms.Timer { Interval = 250 };
        _watchTimer.Tick += (_, _) =>
        {
            if (!IsWindow(_previewParentHwnd))
            {
                _watchTimer.Stop();
                Close();
            }
            else
            {
                Invalidate();
            }
        };
        _watchTimer.Start();

        FormClosed += (_, _) =>
        {
            _watchTimer.Stop();
            _watchTimer.Dispose();
            _previewImg?.Dispose();
        };
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        if (_previewParentHwnd != IntPtr.Zero && IsWindow(_previewParentHwnd))
        {
            SetParent(Handle, _previewParentHwnd);
            int style = GetWindowLong(Handle, GWL_STYLE);
            SetWindowLong(Handle, GWL_STYLE, style | WS_CHILD);
            if (GetClientRect(_previewParentHwnd, out RECT r))
            {
                Bounds = new Rectangle(0, 0, Math.Max(1, r.Right - r.Left), Math.Max(1, r.Bottom - r.Top));
            }
        }
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.HighQuality;
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.Clear(Color.FromArgb(2, 3, 9));

        if (_previewImg != null)
        {
            // Cover-fit Earth Orbital Sunrise cleanly into the mini-monitor viewport
            float scale = Math.Max((float)ClientSize.Width / _previewImg.Width, (float)ClientSize.Height / _previewImg.Height);
            float w = _previewImg.Width * scale;
            float h = _previewImg.Height * scale;
            g.DrawImage(_previewImg, (ClientSize.Width - w) * 0.5f, (ClientSize.Height - h) * 0.5f, w, h);
        }

        // Subtle live champagne clock preview in center (respects Windows 12h/24h format)
        bool is24h = CultureInfo.CurrentCulture.DateTimeFormat.ShortTimePattern.Contains('H');
        string timeStr = DateTime.Now.ToString(is24h ? "HH:mm" : "h:mm");
        using var font = new Font("Georgia", Math.Max(11f, ClientSize.Height * 0.16f), FontStyle.Regular);
        using var shadowBrush = new SolidBrush(Color.FromArgb(170, 2, 4, 12));
        using var goldBrush = new SolidBrush(Color.FromArgb(238, 234, 216, 184));
        var sz = g.MeasureString(timeStr, font);
        float tx = (ClientSize.Width - sz.Width) * 0.5f;
        float ty = (ClientSize.Height - sz.Height) * 0.44f;
        g.DrawString(timeStr, font, shadowBrush, tx + 1, ty + 1);
        g.DrawString(timeStr, font, goldBrush, tx, ty);
    }
}
