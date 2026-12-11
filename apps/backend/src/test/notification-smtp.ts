import { createServer } from "node:net";
import { createInterface } from "node:readline";

export interface ReceivedMail {
  to: string;
  raw: string;
}

export async function withNotificationSmtp(
  received: ReceivedMail[],
  runSuite: () => Promise<void>,
): Promise<void> {
  const server = createServer((socket) => {
    let to = "";
    let data: string[] | undefined;
    socket.setTimeout(3000, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    socket.write("220 localhost ESMTP\r\n");
    const lines = createInterface({ input: socket, crlfDelay: Infinity });
    lines.on("error", () => socket.destroy());
    lines.on("line", (line) => {
      if (data) {
        if (line === ".") {
          received.push({ to, raw: data.join("\r\n") });
          data = undefined;
          socket.write("250 Accepted\r\n");
        } else {
          data.push(line.startsWith("..") ? line.slice(1) : line);
        }
      } else if (line.startsWith("RCPT TO:")) {
        to = line.slice("RCPT TO:".length).trim().replace(/^<|>$/g, "");
        socket.write("250 OK\r\n");
      } else if (line === "DATA") {
        data = [];
        socket.write("354 End with <CRLF>.<CRLF>\r\n");
      } else if (line === "QUIT") {
        socket.end("221 Bye\r\n");
      } else if (/^(EHLO |HELO |MAIL FROM:)/.test(line)) {
        socket.write("250 localhost\r\n");
      } else {
        socket.write("502 Command not implemented\r\n");
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject).listen(0, "127.0.0.1", resolve);
  });
  const previousEnv = {
    EMAIL_SERVER: process.env.EMAIL_SERVER,
    OPENJII_TEST_SMTP_URL: process.env.OPENJII_TEST_SMTP_URL,
  };
  try {
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected a TCP address for the SMTP receiver");
    }
    const url = `smtp://127.0.0.1:${address.port}`;
    process.env.EMAIL_SERVER = url;
    process.env.OPENJII_TEST_SMTP_URL = url;
    await runSuite();
  } finally {
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    await server[Symbol.asyncDispose]();
  }
}

export function readNotificationSmtpMessage({ to, raw }: ReceivedMail) {
  const subject = /^Subject: ([^\r\n]+)/m.exec(raw)?.[1];
  const boundary = /boundary="([^"]+)"/i.exec(raw)?.[1];
  if (!boundary) throw new Error("Expected a multipart notification email");

  // Nodemailer sends these plain-text and HTML parts with quoted-printable or 7bit encoding.
  const parts = raw.split(`\r\n--${boundary}`);
  function body(contentType: string) {
    const part = parts.find((value) => value.startsWith(`\r\nContent-Type: ${contentType};`));
    if (!part) throw new Error(`Expected an SMTP message part with type ${contentType}`);
    const delimiter = part.indexOf("\r\n\r\n");
    const content = part.slice(delimiter + 4);
    if (!part.slice(0, delimiter).includes("Content-Transfer-Encoding: quoted-printable")) {
      return content;
    }
    return content
      .replaceAll("=\r\n", "")
      .replace(/(?:=[A-F0-9]{2})+/gi, (escaped) =>
        Buffer.from(escaped.replaceAll("=", ""), "hex").toString("utf8"),
      );
  }

  return { to, subject, text: body("text/plain"), html: body("text/html") };
}
