import { Env, HttpError } from "./util";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function sendCodeEmail(env: Env, to: string, name: string, code: string, kind: "member" | "team") {
  const place = kind === "member" ? "SkyTeam Member Hub" : "SkyTeam CRM workspace";
  const first = name.split(" ")[0] || "there";
  const text =
    `Hi ${first},\n\nYour ${place} sign-in code is: ${code}\n\n` +
    `It expires in 10 minutes and works once. If you didn't ask for it, ignore this email.\n` +
    `SkyTeam will never ask you for this code or for your broker password.\n\n— SkyTeam Trading Hub`;
  const html = `<!doctype html><html><body style="margin:0;background:#050d1b;font-family:Arial,Helvetica,sans-serif;color:#eef6ff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:480px;background:#10243b;border:1px solid #345579;border-radius:16px">
<tr><td style="padding:28px">
<p style="margin:0 0 6px;font-size:11px;letter-spacing:2px;color:#7ddcff">SKYTEAM TRADING HUB</p>
<h1 style="margin:0 0 18px;font-size:22px;font-weight:600;color:#eef6ff">Your sign-in code</h1>
<p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#b2c7de">Hi ${esc(first)}, use this code to sign in to the ${place}.</p>
<p style="margin:0 0 18px;font-size:34px;letter-spacing:8px;font-weight:700;color:#ffffff">${code}</p>
<p style="margin:0;font-size:12px;line-height:1.6;color:#b2c7de">It expires in 10 minutes and works once. If you didn't ask for it, you can ignore this email. SkyTeam will never ask you for this code or your broker password.</p>
</td></tr></table>
<p style="font-size:11px;color:#6c819a;margin-top:16px">Learn first. Trade responsibly.</p>
</td></tr></table></body></html>`;

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [to],
      reply_to: env.EMAIL_REPLY_TO || undefined,
      subject: `${code} is your SkyTeam sign-in code`,
      text,
      html,
    }),
  });
  if (!response.ok) {
    console.error("Resend error", response.status, await response.text().catch(() => ""));
    throw new HttpError(502, "We couldn't send the email just now. Please try again in a minute.");
  }
}

/** Best-effort notice emails (approval, beta seat, new request). They never block or fail the action that
 *  triggered them: if Resend is not configured or errors, we log it and carry on. Returns true if sent. */
export async function sendNotice(env: Env, to: string | string[], subject: string, heading: string,
  lines: string[], button?: { label: string; url: string }): Promise<boolean> {
  const list = (Array.isArray(to) ? to : [to]).map((s) => s.trim()).filter(Boolean);
  if (!list.length || !env.RESEND_API_KEY || env.DEV_SHOW_CODES === "1") return false;
  const text = `${heading}\n\n${lines.join("\n\n")}${button ? `\n\n${button.label}: ${button.url}` : ""}\n\nLearn first. Trade responsibly.\n— SkyTeam Trading Hub`;
  const html = `<!doctype html><html><body style="margin:0;background:#050d1b;font-family:Arial,Helvetica,sans-serif;color:#eef6ff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:520px;background:#10243b;border:1px solid #345579;border-radius:16px">
<tr><td style="padding:28px">
<p style="margin:0 0 6px;font-size:11px;letter-spacing:2px;color:#7ddcff">SKYTEAM TRADING HUB</p>
<h1 style="margin:0 0 18px;font-size:22px;font-weight:600;color:#eef6ff">${esc(heading)}</h1>
${lines.map((l) => `<p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#b2c7de">${esc(l)}</p>`).join("")}
${button ? `<p style="margin:22px 0 6px"><a href="${esc(button.url)}" style="display:inline-block;background:#2f6fe4;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:10px">${esc(button.label)}</a></p>` : ""}
</td></tr></table>
<p style="font-size:11px;color:#6c819a;margin-top:16px">Learn first. Trade responsibly. Education only, not financial advice.</p>
</td></tr></table></body></html>`;
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: list, reply_to: env.EMAIL_REPLY_TO || undefined, subject, text, html }),
    });
    if (!r.ok) console.error("Resend notice error", r.status, await r.text().catch(() => ""));
    return r.ok;
  } catch (err) {
    console.error("Resend notice failed", err);
    return false;
  }
}

const first = (name: string) => (name || "").trim().split(/\s+/)[0] || "there";
const site = (request: Request) => new URL(request.url).origin;

export const notices = {
  approved: (env: Env, request: Request, m: { name: string; email: string }) =>
    sendNotice(env, m.email, "You're approved: welcome to the SkyTeam Member Hub", `Welcome, ${first(m.name)}!`, [
      "Your SkyTeam membership is approved. You can now sign in to the Member Hub: lessons, the pre-trade checklist, your private trading journal and the live trading room.",
      "To sign in: open the Member Hub, choose Member sign-in, and enter this email address. We'll email you a 6-digit code (there is no password). You stay signed in for 30 days.",
      "SkyTeam will never ask for your sign-in code or your broker password.",
    ], { label: "Open the Member Hub", url: `${site(request)}/members` }),

  beta: (env: Env, request: Request, m: { name: string; email: string }) =>
    sendNotice(env, m.email, "You're in the SkyTeam Smart Terminal Premium Beta", `You have a Premium Beta seat, ${first(m.name)}`, [
      "You're one of the first members testing the SkyTeam Smart Terminal: live charts with the team's levels, session maps, and a practice account with simulated money at live prices.",
      "To open it: sign in to the Member Hub, go to the Premium Beta tab and press Open the Smart Terminal. If it shows Offline, the terminal is restarting; try again a little later.",
      "Everything in the terminal is for education and practice. Nothing there is a trade signal.",
    ], { label: "Go to the Member Hub", url: `${site(request)}/members` }),

  vip: (env: Env, request: Request, m: { name: string; email: string }) =>
    sendNotice(env, m.email, "You're a SkyTeam VIP: Lolo Ben's Masterclass is open", `Welcome to VIP, ${first(m.name)}`, [
      "Lolo Ben's Masterclass is now open for you: the classes start from zero and go one small step at a time, with drawings and questions.",
      "To open it: sign in to the Member Hub and press Lolo Ben's Masterclass.",
      "The classes are for VIP members only, so please don't share them. They are for learning and practice. Nothing in them is a trade signal or a promise of profit.",
    ], { label: "Open the Member Hub", url: `${site(request)}/members` }),

  newRequest: (env: Env, request: Request, r: { name: string; email: string; uid: string; review: boolean }) =>
    sendNotice(env, `${env.OWNER_EMAILS},${env.MANAGER_EMAILS || ""}`.split(","),
      `New member request: ${r.name}${r.review ? " (needs a manual check)" : ""}`, "New Member Hub access request", [
        `${r.name} (${r.email}) asked for member access with ACCM UID ${r.uid}.`,
        r.review
          ? "Their email or UID is already on another member, so it's in Member requests under \"needs a manual check\". Check the UID, then Approve or Dismiss."
          : "Check the UID against your ACCM referral list, then Approve or Reject it in Member requests.",
      ], { label: "Open Member requests", url: `${site(request)}/crm` }),
};
