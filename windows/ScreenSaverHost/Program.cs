using System;
using System.IO;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace JCosmos.ScreenSaver;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();

        string mode = "s";
        IntPtr previewHwnd = IntPtr.Zero;

        if (args.Length > 0)
        {
            string raw = args[0].Trim().ToLowerInvariant();
            if (raw.StartsWith("/c") || raw.StartsWith("-c"))
            {
                mode = "c";
            }
            else if (raw.StartsWith("/p") || raw.StartsWith("-p"))
            {
                mode = "p";
                string? hwndText = null;
                int colon = raw.IndexOf(':');
                if (colon >= 0 && colon + 1 < raw.Length)
                    hwndText = raw[(colon + 1)..];
                else if (args.Length > 1)
                    hwndText = args[1].Trim();

                if (long.TryParse(hwndText, out long hVal) && hVal != 0)
                    previewHwnd = new IntPtr(hVal);
            }
            else if (raw.StartsWith("/s") || raw.StartsWith("-s"))
            {
                mode = "s";
            }
        }

        if (mode == "c")
        {
            Application.Run(new ConfigDialog(ResolveDesktopExePath()));
            return;
        }

        if (mode == "p")
        {
            if (previewHwnd == IntPtr.Zero) return;
            Application.Run(new PreviewForm(previewHwnd));
            return;
        }

        // `/s`: Official Fullscreen Screen Saver with single-instance Mutex guard
        using var mutex = new Mutex(true, @"Local\J-Cosmos-ScreenSaver-SingleInstance", out bool createdNew);
        if (!createdNew) return;

        string? assetsDir = ResolveAssetsDirectory();
        if (assetsDir == null)
        {
            MessageBox.Show(
                "找不到 J-Cosmos 螢幕保護程式資源目錄（assets\\screensaver\\index.html）。\n請透過 J-Cosmos-Setup.exe 重新安裝。",
                "J-Cosmos 螢幕保護程式",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error
            );
            return;
        }

        Application.Run(new ScreenSaverAppContext(assetsDir));
    }

    private static string? ResolveAssetsDirectory()
    {
        string baseDir = AppContext.BaseDirectory;
        string[] candidates =
        {
            Path.Combine(baseDir, "assets"),
            Path.Combine(baseDir, "assets", "screensaver"),
            Path.Combine(baseDir, "..", "assets"),
            Path.GetFullPath(Path.Combine(baseDir, "..", "..", "..", "..", "dist-screensaver")),
        };

        foreach (string c in candidates)
        {
            if (File.Exists(Path.Combine(c, "screensaver.html")) || File.Exists(Path.Combine(c, "index.html")))
                return Path.GetFullPath(c);
        }

        // Crucial when Windows launches J-Cosmos.scr from C:\Windows\System32!
        foreach (RegistryKey root in new[] { Registry.LocalMachine, Registry.CurrentUser })
        {
            try
            {
                using var key = root.OpenSubKey(@"Software\J-Cosmos");
                string? installDir = key?.GetValue("InstallDir") as string;
                if (!string.IsNullOrWhiteSpace(installDir))
                {
                    foreach (string sub in new[] { "assets", Path.Combine("assets", "screensaver") })
                    {
                        string regCandidate = Path.Combine(installDir, sub);
                        if (File.Exists(Path.Combine(regCandidate, "screensaver.html")) ||
                            File.Exists(Path.Combine(regCandidate, "index.html")))
                            return regCandidate;
                    }
                }
            }
            catch { }
        }

        return null;
    }

    private static string? ResolveDesktopExePath()
    {
        string baseDir = AppContext.BaseDirectory;
        string local = Path.Combine(baseDir, "J-Cosmos.exe");
        if (File.Exists(local)) return local;

        foreach (RegistryKey root in new[] { Registry.LocalMachine, Registry.CurrentUser })
        {
            try
            {
                using var key = root.OpenSubKey(@"Software\J-Cosmos");
                string? installDir = key?.GetValue("InstallDir") as string;
                if (!string.IsNullOrWhiteSpace(installDir))
                {
                    string exe = Path.Combine(installDir, "J-Cosmos.exe");
                    if (File.Exists(exe)) return exe;
                }
            }
            catch { }
        }
        return null;
    }
}
