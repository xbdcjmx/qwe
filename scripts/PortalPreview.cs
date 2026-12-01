using System;
using System.Drawing;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal static class PortalPreview
{
    private const string DefaultPortalUrl = "https://jxw.sylu.edu.cn/xtgl/login_slogin.html";

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length != 1 || !File.Exists(args[0])) return 1;
        string script = File.ReadAllText(args[0]);
        string profile = Path.Combine(Path.GetTempPath(), "scholarpulse-portal-" + Guid.NewGuid().ToString("N"));
        try
        {
            return ShowBrowser(script, profile);
        }
        finally
        {
            try { Directory.Delete(profile, true); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }

    private static int ShowBrowser(string script, string profile)
    {
        Application.EnableVisualStyles();
        int exitCode = 0;
        var serializer = new JavaScriptSerializer();
        using (var window = new Form())
        using (var browser = new WebView2())
        {
            window.Text = "ScholarPulse · 教务导课浏览器";
            window.ClientSize = new Size(980, 760);
            window.MinimumSize = new Size(580, 430);
            window.StartPosition = FormStartPosition.CenterScreen;
            window.Font = new Font("Microsoft YaHei UI", 9);
            browser.Dock = DockStyle.Fill;

            var toolbar = new FlowLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(8, 5, 8, 2) };
            var status = new Label { Dock = DockStyle.Fill, AutoEllipsis = true, Padding = new Padding(12, 4, 4, 2) };
            var layout = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 3 };
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 44));
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 30));
            layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            layout.Controls.Add(toolbar, 0, 0);
            layout.Controls.Add(status, 0, 1);
            layout.Controls.Add(browser, 0, 2);
            window.Controls.Add(layout);

            var back = new Button { Text = "后退", AutoSize = true, Enabled = false };
            var reload = new Button { Text = "刷新", AutoSize = true, Enabled = false };
            var collect = new Button { Text = "识别课表", AutoSize = true, Enabled = false };
            var close = new Button { Text = "关闭", AutoSize = true };
            toolbar.Controls.AddRange(new Control[] { back, reload, collect, close });
            close.Click += (sender, evt) => window.Close();
            back.Click += (sender, evt) => { if (browser.CanGoBack) browser.GoBack(); };
            reload.Click += (sender, evt) => browser.Reload();
            collect.Click += async (sender, evt) =>
            {
                collect.Enabled = false;
                try
                {
                    string json = await browser.ExecuteScriptAsync(script);
                    string table = serializer.DeserializeObject(json) as string;
                    if (!String.IsNullOrWhiteSpace(table) && Encoding.UTF8.GetByteCount(table) <= 180000)
                    {
                        using (var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)))
                            output.WriteLine(serializer.Serialize(new { timetableHtml = table }));
                        window.Close();
                    }
                    else
                    {
                        status.Text = "未发现可导入的表格。请先登录并打开「我的课表」。";
                    }
                }
                catch (Exception)
                {
                    status.Text = "无法读取当前页面。请刷新教务页后重试。";
                }
                finally
                {
                    if (!window.IsDisposed) collect.Enabled = true;
                }
            };
            window.Shown += async (sender, evt) =>
            {
                status.Text = "正在打开本科教务…";
                try
                {
                    var environment = await CoreWebView2Environment.CreateAsync(null, profile);
                    if (window.IsDisposed) return;
                    await browser.EnsureCoreWebView2Async(environment);
                    if (window.IsDisposed) return;
                    var core = browser.CoreWebView2;
                    core.Settings.AreDevToolsEnabled = false;
                    core.Settings.IsWebMessageEnabled = false;
                    core.PermissionRequested += (s, e) => e.State = CoreWebView2PermissionState.Deny;
                    core.NavigationStarting += (s, e) =>
                    {
                        if (!IsHttps(e.Uri)) e.Cancel = true;
                        collect.Enabled = false;
                    };
                    core.NewWindowRequested += (s, e) =>
                    {
                        e.Handled = true;
                        if (IsHttps(e.Uri)) core.Navigate(e.Uri);
                    };
                    core.NavigationCompleted += (s, e) =>
                    {
                        back.Enabled = core.CanGoBack;
                        reload.Enabled = true;
                        collect.Enabled = e.IsSuccess && e.HttpStatusCode < 400;
                        status.Text = collect.Enabled
                            ? "打开「我的课表」后点击识别课表"
                            : "教务页加载失败。请检查网络后刷新。";
                    };
                    string targetUrl = args.Length > 0 && args[0].StartsWith("http", StringComparison.OrdinalIgnoreCase)
                        ? args[0]
                        : DefaultPortalUrl;
                    core.Navigate(targetUrl);
                }
                catch (Exception)
                {
                    if (window.IsDisposed) return;
                    exitCode = 1;
                    MessageBox.Show(window, "无法启动教务浏览器。请检查系统的 Microsoft Edge WebView2 Runtime。", "ScholarPulse");
                    window.Close();
                }
            };
            Application.Run(window);
        }
        return exitCode;
    }

    private static bool IsHttps(string value)
    {
        Uri uri;
        return Uri.TryCreate(value, UriKind.Absolute, out uri) && uri.Scheme == Uri.UriSchemeHttps && uri.UserInfo.Length == 0;
    }
}
