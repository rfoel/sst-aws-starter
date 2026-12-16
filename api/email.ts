// Login code emails through Amazon SES ($0.10 per 1,000). Without a domain (dev stages), the code is only
// logged, so `sst dev` prints it in your terminal.
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';

const ses = new SESv2Client({});
const FROM = process.env.MAIL_FROM;

export async function sendLoginCode(to: string, code: string) {
  if (!FROM) {
    console.log(`login code for ${to}: ${code}`);
    return;
  }
  const text = `Your login code is ${code}. It expires in 10 minutes.\n\nIf you didn't ask for it, ignore this email.`;
  await ses.send(
    new SendEmailCommand({
      FromEmailAddress: FROM,
      Destination: { ToAddresses: [to] },
      Content: {
        Simple: {
          Subject: { Data: `Your login code: ${code}` },
          Body: {
            Text: { Data: text },
            Html: { Data: `<p>Your login code is <strong style="font-size:24px">${code}</strong>.</p><p>It expires in 10 minutes. If you didn't ask for it, ignore this email.</p>` },
          },
        },
      },
    }),
  );
}
