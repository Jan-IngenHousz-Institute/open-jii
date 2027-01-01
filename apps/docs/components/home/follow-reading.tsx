import Link from "next/link";

import { Calculation } from "./calculation";
import styles from "./follow-reading.module.css";
import { reading } from "./reading";
import { WeekChart } from "./week-chart";

interface Chapter {
  href: string;
  title: string;
}

const inTheField: Chapter[] = [
  { href: "/guide/get-started/create-account", title: "Create your account" },
  { href: "/guide/experiments", title: "Set up an experiment" },
  { href: "/guide/devices-protocols", title: "Choose a device and a protocol" },
  { href: "/guide/measuring", title: "Measure with the Android app" },
  { href: "/guide/devices-protocols/continuous-sensors", title: "Leave sensors on the leaf" },
];

const onYourScreen: Chapter[] = [
  { href: "/guide/data-analysis/viewing-data", title: "Look at your data" },
  { href: "/guide/data-analysis/exporting-data", title: "Export it" },
  { href: "/guide/sharing/visibility-embargo", title: "Keep it private, or publish it" },
  { href: "/guide/organizations", title: "Work as a group" },
];

const inYourCode: Chapter[] = [
  { href: "/guide/devices-protocols/writing-macros", title: "Write a calculation" },
  { href: "/api", title: "Read the API reference" },
  { href: "/developers/device-integration", title: "Connect a device" },
  { href: "/developers", title: "See how openJII is built" },
];

/** The three ways into the docs, each showing the same reading at the next place it goes. */
export function FollowReading() {
  return (
    <div className={styles.path}>
      <section className={styles.field} aria-labelledby="in-the-field">
        <img
          className={styles.photo}
          src="/img/home/clamp.webp"
          alt="Two hands close a MultispeQ around a barley leaf in a field"
          width={1600}
          height={1067}
          loading="lazy"
        />
        <div className={styles.fieldText}>
          <h2 id="in-the-field" className={styles.heading}>
            In the field
          </h2>
          <p>Clamp a leaf, wait a few seconds, walk on to the next one.</p>
          <Chapters chapters={inTheField} />
        </div>
      </section>

      <section className={styles.screen} aria-labelledby="on-your-screen">
        <div className={styles.screenText}>
          <h2 id="on-your-screen" className={styles.heading}>
            On your screen
          </h2>
          <p>
            Your flash is the gold dot, one of {reading.flashes.toLocaleString("en-GB")} in this
            chart. Every day the leaves put less of the light to work around noon.
          </p>
          <Chapters chapters={onYourScreen} />
        </div>
        <WeekChart />
      </section>

      <section className={styles.code} aria-labelledby="in-your-code">
        <div className={styles.codeText}>
          <h2 id="in-your-code" className={styles.heading}>
            In your code
          </h2>
          <p>
            A few lines of Python turn a flash into a number.{" "}
            <span data-needs-scripts>Change the two readings and see, then write your own.</span>
          </p>
          <Chapters chapters={inYourCode} />
        </div>
        <Calculation />
      </section>
    </div>
  );
}

function Chapters({ chapters }: { chapters: Chapter[] }) {
  return (
    <ul className={styles.chapters}>
      {chapters.map(({ href, title }) => (
        <li key={href}>
          <Link href={href}>{title}</Link>
        </li>
      ))}
    </ul>
  );
}
