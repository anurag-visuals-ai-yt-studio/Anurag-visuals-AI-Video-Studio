using System;
using System.Diagnostics;
using System.IO;
using System.Net.Sockets;
using System.Threading;

class BhaktiStudioLauncher {
    static bool IsPortOpen(string host, int port) {
        try {
            using (var client = new TcpClient()) {
                var res = client.BeginConnect(host, port, null, null);
                bool ok = res.AsyncWaitHandle.WaitOne(TimeSpan.FromMilliseconds(350));
                if (ok) { client.EndConnect(res); return true; }
            }
        } catch {}
        return false;
    }

    static void Main() {
        string baseDir = AppDomain.CurrentDomain.BaseDirectory;
        string appDir = File.Exists(Path.Combine(baseDir, "backend", "server.js"))
            ? baseDir
            : Path.GetFullPath(Path.Combine(baseDir, ".."));

        if (!IsPortOpen("127.0.0.1", 4200)) {
            string serverJs = Path.Combine(appDir, "backend", "server.js");
            if (File.Exists(serverJs)) {
                var psi = new ProcessStartInfo("node", "\"" + serverJs + "\"") {
                    WorkingDirectory = appDir,
                    UseShellExecute = false,
                    CreateNoWindow = true
                };
                Process.Start(psi);
                for (int i = 0; i < 20; i++) {
                    if (IsPortOpen("127.0.0.1", 4200)) break;
                    Thread.Sleep(250);
                }
            }
        }

        string url = "http://127.0.0.1:4200";
        string[] browsers = new string[] {
            @"C:\Program Files\Google\Chrome\Application\chrome.exe",
            @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            @"C:\Program Files\Microsoft\Edge\Application\msedge.exe"
        };
        foreach (string b in browsers) {
            if (File.Exists(b)) {
                Process.Start(b, "--app=" + url + " --window-size=1360,860");
                return;
            }
        }
        Process.Start(url);
    }
}
