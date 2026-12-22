using System;
using System.IO;
using System.Windows.Forms;
using Microsoft.Win32;

namespace JCosmos.Desktop;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();

        string? assetsDir = ResolveAssetsDirectory();
        if (assetsDir == null)
        {
            MessageBox.Show(
                "找不到 J-Cosmos 本機資源目錄（assets\\desktop\\index.html）。\n請透過 J-Cosmos-Setup.exe 完整安裝，切勿單獨複製執行檔。",
                "J-Cosmos — 資源目錄遺失",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error
            );
            return;
        }

        Application.Run(new DesktopForm(assetsDir));
    }

    private static string? ResolveAssetsDirectory()
    {
        string baseDir = AppContext.BaseDirectory;
        string[] candidates =
        {
            Path.Combine(baseDir, "assets"),
            Path.Combine(baseDir, "assets", "desktop"),
            Path.Combine(baseDir, "..", "assets"),
            Path.GetFullPath(Path.Combine(baseDir, "..", "..", "..", "..", "dist-desktop")),
        };

        foreach (string c in candidates)
        {
            if (File.Exists(Path.Combine(c, "index.html")))
                return Path.GetFullPath(c);
        }

        // Fallback: check installed directory recorded in Windows Registry
        foreach (RegistryKey root in new[] { Registry.LocalMachine, Registry.CurrentUser })
        {
            try
            {
                using var key = root.OpenSubKey(@"Software\J-Cosmos");
                string? installDir = key?.GetValue("InstallDir") as string;
                if (!string.IsNullOrWhiteSpace(installDir))
                {
                    foreach (string sub in new[] { "assets", Path.Combine("assets", "desktop") })
                    {
                        string regCandidate = Path.Combine(installDir, sub);
                        if (File.Exists(Path.Combine(regCandidate, "index.html")))
                            return regCandidate;
                    }
                }
            }
            catch { }
        }

        return null;
    }
}
