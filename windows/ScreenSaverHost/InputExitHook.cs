using System;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;

namespace JCosmos.ScreenSaver;

/// <summary>
/// Low-level Win32 mouse & keyboard hooks that detect genuine user input even while WebView2
/// child windows hold input focus, filtering out optical mouse sensor micro-jitter (< 14 px)
/// and startup residual motion (first 650 ms).
/// </summary>
internal sealed class InputExitHook : IDisposable
{
    private const int WH_KEYBOARD_LL = 13;
    private const int WH_MOUSE_LL = 14;
    private const int WM_MOUSEMOVE = 0x0200;
    private const int WM_LBUTTONDOWN = 0x0201;
    private const int WM_RBUTTONDOWN = 0x0204;
    private const int WM_MBUTTONDOWN = 0x0207;
    private const int WM_MOUSEWHEEL = 0x020A;
    private const int WM_KEYDOWN = 0x0100;
    private const int WM_SYSKEYDOWN = 0x0104;

    private const int JITTER_THRESHOLD_PX = 14;
    private const int STARTUP_GRACE_MS = 650;

    private delegate IntPtr LowLevelHookProc(int nCode, IntPtr wParam, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT { public int x; public int y; }

    [StructLayout(LayoutKind.Sequential)]
    private struct MSLLHOOKSTRUCT
    {
        public POINT pt;
        public uint mouseData;
        public uint flags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelHookProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool UnhookWindowsHookEx(IntPtr hhk);

    [DllImport("user32.dll")]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr GetModuleHandle(string? lpModuleName);

    private readonly Action _onExitRequested;
    private readonly LowLevelHookProc _mouseProc;
    private readonly LowLevelHookProc _keyProc;
    private readonly Stopwatch _uptime = Stopwatch.StartNew();

    private IntPtr _mouseHookId = IntPtr.Zero;
    private IntPtr _keyHookId = IntPtr.Zero;
    private Point? _anchorMousePt;
    private bool _triggered;
    private bool _disposed;

    public InputExitHook(Action onExitRequested)
    {
        _onExitRequested = onExitRequested;
        _mouseProc = MouseHookCallback;
        _keyProc = KeyboardHookCallback;

        using var proc = Process.GetCurrentProcess();
        using var mod = proc.MainModule;
        IntPtr hMod = GetModuleHandle(mod?.ModuleName);

        _mouseHookId = SetWindowsHookEx(WH_MOUSE_LL, _mouseProc, hMod, 0);
        _keyHookId = SetWindowsHookEx(WH_KEYBOARD_LL, _keyProc, hMod, 0);
    }

    private IntPtr MouseHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0 && !_triggered && _uptime.ElapsedMilliseconds >= STARTUP_GRACE_MS)
        {
            int msg = wParam.ToInt32();
            if (msg == WM_LBUTTONDOWN || msg == WM_RBUTTONDOWN || msg == WM_MBUTTONDOWN || msg == WM_MOUSEWHEEL)
            {
                TriggerExit();
            }
            else if (msg == WM_MOUSEMOVE)
            {
                var info = Marshal.PtrToStructure<MSLLHOOKSTRUCT>(lParam);
                var pt = new Point(info.pt.x, info.pt.y);
                if (_anchorMousePt == null)
                {
                    _anchorMousePt = pt;
                }
                else
                {
                    int dx = pt.X - _anchorMousePt.Value.X;
                    int dy = pt.Y - _anchorMousePt.Value.Y;
                    if (dx * dx + dy * dy >= JITTER_THRESHOLD_PX * JITTER_THRESHOLD_PX)
                    {
                        TriggerExit();
                    }
                }
            }
        }
        return CallNextHookEx(_mouseHookId, nCode, wParam, lParam);
    }

    private IntPtr KeyboardHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0 && !_triggered && _uptime.ElapsedMilliseconds >= STARTUP_GRACE_MS)
        {
            int msg = wParam.ToInt32();
            if (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN)
            {
                TriggerExit();
            }
        }
        return CallNextHookEx(_keyHookId, nCode, wParam, lParam);
    }

    private void TriggerExit()
    {
        if (_triggered) return;
        _triggered = true;
        _onExitRequested();
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        if (_mouseHookId != IntPtr.Zero)
        {
            UnhookWindowsHookEx(_mouseHookId);
            _mouseHookId = IntPtr.Zero;
        }
        if (_keyHookId != IntPtr.Zero)
        {
            UnhookWindowsHookEx(_keyHookId);
            _keyHookId = IntPtr.Zero;
        }
    }
}
