using System;
using System.Drawing;
using System.IO;
using System.Text;
using System.Windows.Forms;

namespace DshApprovalDialog
{
    internal sealed class ApprovalForm : Form
    {
        private readonly Button _allowBtn;
        private readonly Button _denyBtn;
        private readonly Label _timerLabel;
        private readonly Timer _countdownTimer;
        private readonly Timer _unlockTimer;
        private int _remainingSec;

        public bool Approved { get; private set; }
        public bool TimedOut { get; private set; }

        public ApprovalForm(string sessionLabel, string reason, string commandText, int timeoutSeconds)
        {
            _remainingSec = Math.Max(5, timeoutSeconds);

            Text = "DSH 安全审批 - 堡垒机 SSH 写操作确认";
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            TopMost = true;
            ShowInTaskbar = true;
            ClientSize = new Size(640, 390);
            Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Regular);
            BackColor = Color.FromArgb(248, 249, 251);

            var headerPanel = new Panel
            {
                Dock = DockStyle.Top,
                Height = 62,
                BackColor = Color.FromArgb(180, 48, 34),
                Padding = new Padding(16, 10, 16, 10)
            };

            var titleLabel = new Label
            {
                Text = "AI Agent 请求执行写操作 / 非只读命令",
                ForeColor = Color.White,
                Font = new Font("Microsoft YaHei UI", 11.5f, FontStyle.Bold),
                AutoSize = true,
                Location = new Point(16, 10)
            };
            var subLabel = new Label
            {
                Text = "请核对目标主机标签与完整命令，确认无误后再点击允许。",
                ForeColor = Color.FromArgb(255, 228, 224),
                Font = new Font("Microsoft YaHei UI", 8.8f, FontStyle.Regular),
                AutoSize = true,
                Location = new Point(16, 36)
            };
            headerPanel.Controls.Add(titleLabel);
            headerPanel.Controls.Add(subLabel);

            var sessionTitle = new Label
            {
                Text = "目标 Xshell 会话：",
                Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold),
                Location = new Point(18, 76),
                AutoSize = true
            };
            var sessionValue = new Label
            {
                Text = string.IsNullOrWhiteSpace(sessionLabel) ? "(未命名会话)" : sessionLabel,
                Location = new Point(142, 76),
                Size = new Size(478, 22),
                AutoEllipsis = true
            };

            var reasonTitle = new Label
            {
                Text = "触发审批原因：",
                Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold),
                Location = new Point(18, 104),
                AutoSize = true
            };
            var reasonValue = new Label
            {
                Text = string.IsNullOrWhiteSpace(reason) ? "非只读白名单命令" : reason,
                ForeColor = Color.FromArgb(158, 42, 27),
                Location = new Point(142, 104),
                Size = new Size(478, 22),
                AutoEllipsis = true
            };

            var cmdTitle = new Label
            {
                Text = "待执行完整内容（请逐字核对）：",
                Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold),
                Location = new Point(18, 134),
                AutoSize = true
            };

            var cmdBox = new TextBox
            {
                Multiline = true,
                ReadOnly = true,
                WordWrap = true,
                ScrollBars = ScrollBars.Vertical,
                BackColor = Color.FromArgb(24, 27, 32),
                ForeColor = Color.FromArgb(238, 242, 246),
                Font = new Font("Consolas", 10.5f, FontStyle.Regular),
                Location = new Point(18, 160),
                Size = new Size(604, 158),
                Text = commandText ?? string.Empty,
                TabStop = false
            };

            _timerLabel = new Label
            {
                Text = FormatCountdown(_remainingSec),
                ForeColor = Color.FromArgb(90, 96, 108),
                Location = new Point(18, 338),
                AutoSize = true
            };

            _denyBtn = new Button
            {
                Text = "拒绝 (Esc)",
                Location = new Point(366, 330),
                Size = new Size(118, 38),
                BackColor = Color.White,
                FlatStyle = FlatStyle.System
            };
            _denyBtn.Click += (s, e) =>
            {
                Approved = false;
                DialogResult = DialogResult.Cancel;
                Close();
            };

            _allowBtn = new Button
            {
                Text = "允许执行本次",
                Location = new Point(494, 330),
                Size = new Size(128, 38),
                Enabled = false,
                BackColor = Color.FromArgb(180, 48, 34),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            _allowBtn.FlatAppearance.BorderSize = 0;
            _allowBtn.Click += (s, e) =>
            {
                Approved = true;
                DialogResult = DialogResult.OK;
                Close();
            };

            // Default CancelButton is Deny; deliberately do NOT set AcceptButton to Allow
            // so accidental Enter keystrokes can never approve a write command.
            CancelButton = _denyBtn;

            Controls.Add(headerPanel);
            Controls.Add(sessionTitle);
            Controls.Add(sessionValue);
            Controls.Add(reasonTitle);
            Controls.Add(reasonValue);
            Controls.Add(cmdTitle);
            Controls.Add(cmdBox);
            Controls.Add(_timerLabel);
            Controls.Add(_denyBtn);
            Controls.Add(_allowBtn);

            // Brief 450ms guard before enabling Allow button to prevent accidental clicks/keypresses.
            _unlockTimer = new Timer { Interval = 450 };
            _unlockTimer.Tick += (s, e) =>
            {
                _unlockTimer.Stop();
                _allowBtn.Enabled = true;
            };

            _countdownTimer = new Timer { Interval = 1000 };
            _countdownTimer.Tick += (s, e) =>
            {
                _remainingSec--;
                if (_remainingSec <= 0)
                {
                    _countdownTimer.Stop();
                    TimedOut = true;
                    Approved = false;
                    DialogResult = DialogResult.Cancel;
                    Close();
                }
                else
                {
                    _timerLabel.Text = FormatCountdown(_remainingSec);
                }
            };

            Shown += (s, e) =>
            {
                Activate();
                _denyBtn.Focus();
                _unlockTimer.Start();
                _countdownTimer.Start();
            };

            FormClosed += (s, e) =>
            {
                _unlockTimer.Stop();
                _countdownTimer.Stop();
            };
        }

        private static string FormatCountdown(int sec)
        {
            return "未操作将在 " + sec + " 秒后自动拒绝";
        }
    }

    internal static class Program
    {
        private static string DecodeB64(string line)
        {
            if (string.IsNullOrEmpty(line)) return string.Empty;
            try
            {
                return Encoding.UTF8.GetString(Convert.FromBase64String(line.Trim()));
            }
            catch
            {
                return string.Empty;
            }
        }

        [STAThread]
        private static int Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            // Protocol on stdin (4 lines, base64-encoded UTF-8 for lines 1..3, integer seconds for line 4):
            // Line 1: base64(sessionLabel)
            // Line 2: base64(reason)
            // Line 3: base64(commandText)
            // Line 4: timeoutSeconds
            string raw;
            using (var sr = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8))
            {
                raw = sr.ReadToEnd();
            }

            string[] lines = raw.Replace("\r\n", "\n").Split('\n');
            string sessionLabel = lines.Length > 0 ? DecodeB64(lines[0]) : string.Empty;
            string reason = lines.Length > 1 ? DecodeB64(lines[1]) : string.Empty;
            string commandText = lines.Length > 2 ? DecodeB64(lines[2]) : string.Empty;
            int timeoutSec = 60;
            if (lines.Length > 3)
            {
                int parsed;
                if (int.TryParse(lines[3].Trim(), out parsed) && parsed >= 5 && parsed <= 300)
                {
                    timeoutSec = parsed;
                }
            }

            using (var form = new ApprovalForm(sessionLabel, reason, commandText, timeoutSec))
            {
                form.ShowDialog();
                if (form.Approved)
                {
                    Console.WriteLine("APPROVED");
                    return 0;
                }
                Console.WriteLine(form.TimedOut ? "TIMED_OUT" : "DENIED");
                return 1;
            }
        }
    }
}
