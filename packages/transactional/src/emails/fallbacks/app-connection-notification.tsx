import { Button, Link, Section, Text } from "@react-email/components";

import { EmailLayout } from "../../components/email-layout.tsx";

interface AppConnectionNotificationProps {
  host: string;
  baseUrl: string;
  securityUrl: string;
  subject: string;
  appName?: string;
  connection?: { time: string; permissions: string[] };
}

function truncateAppName(name: string): string {
  const characters = Array.from(name);
  return characters.length > 32 ? `${characters.slice(0, 31).join("").trimEnd()}…` : name;
}

export function AppConnectionNotification({
  host,
  baseUrl,
  securityUrl,
  subject,
  appName,
  connection,
}: AppConnectionNotificationProps) {
  const app = appName ? (
    <strong style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}>
      {truncateAppName(appName)}
    </strong>
  ) : (
    "An app"
  );

  return (
    <EmailLayout preview={subject} senderName="openJII" host={host} baseUrl={baseUrl}>
      <Section className="rounded-t-xl bg-white px-8 pb-4 pt-8">
        <Text className="mb-2 mt-0 text-center text-[24px] font-semibold text-gray-800">
          {connection ? "An app was connected" : "An app was disconnected"}
        </Text>
        <Text className="mb-6 mt-0 text-center text-[16px] leading-relaxed text-gray-600">
          {connection ? (
            <>
              {app} was connected to your openJII account on {connection.time}.
            </>
          ) : (
            <>{app} was disconnected from your openJII account.</>
          )}
        </Text>
        {connection?.permissions.map((permission) => (
          <Text key={permission} className="my-2 text-center text-[16px] text-gray-600">
            {permission}
          </Text>
        ))}
        <Section className="mb-6 mt-6 text-center">
          <Button
            className="rounded-lg bg-[#005E5E] px-8 py-4 font-semibold text-white no-underline"
            href={securityUrl}
          >
            Open Security
          </Button>
        </Section>
        <Text className="mb-0 mt-0 text-center text-[14px] leading-relaxed text-gray-500">
          If you did not make this change, please contact{" "}
          <Link href="mailto:openjii@jii.org">openjii@jii.org</Link>.
        </Text>
      </Section>
    </EmailLayout>
  );
}

export default AppConnectionNotification;
