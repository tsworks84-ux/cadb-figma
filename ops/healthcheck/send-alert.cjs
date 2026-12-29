// Sends one health-check email using the prod API's SMTP settings.
// usage: node send-alert.cjs <to[,to2]> <subject> <body>
// Reads SMTP_* from ~/CADB/apps/api/.env and loads nodemailer from the
// prod install, so nothing extra needs installing on the box.
const fs = require("fs");
const path = require("path");

const [to, subject, body] = process.argv.slice(2);
if (!to || !subject) {
  console.error("usage: send-alert.cjs <to> <subject> <body>");
  process.exit(2);
}

const HOME = "/home/ubuntu";
const env = {};
for (const line of fs.readFileSync(`${HOME}/CADB/apps/api/.env`, "utf8").split("\n")) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
}

const pnpmDir = `${HOME}/CADB/node_modules/.pnpm`;
const pkg = fs.readdirSync(pnpmDir).filter((d) => d.startsWith("nodemailer@")).sort().pop();
if (!pkg) {
  console.error("nodemailer not found under " + pnpmDir);
  process.exit(1);
}
const nodemailer = require(path.join(pnpmDir, pkg, "node_modules", "nodemailer"));

const transport = nodemailer.createTransport({
  host: env.SMTP_HOST,
  port: parseInt(env.SMTP_PORT || "587", 10),
  secure: env.SMTP_SECURE === "true",
  auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
});

transport
  .sendMail({ from: env.SMTP_FROM || env.SMTP_USER, to, subject, text: body })
  .then((info) => console.log(`[${new Date().toISOString()}] mailed "${subject}" -> ${info.messageId}`))
  .catch((err) => {
    console.error(`[${new Date().toISOString()}] mail error: ${err.message}`);
    process.exit(1);
  });
