import { goldButtonClass } from "@/components/gold-button";
import { FollowReading } from "@/components/home/follow-reading";
import { LeafReading } from "@/components/home/leaf-reading";
import Link from "next/link";

export default function HomePage() {
  return (
    <main className="flex flex-1 flex-col">
      <LeafReading>
        <h1 className="text-[clamp(2.75rem,1.6rem+4.6vw,5rem)] leading-[1.02] tracking-tight">
          Measure your first leaf
        </h1>
        <p className="mt-5 text-xl leading-[1.4]">
          Learn to take a reading, make sense of the data and build on openJII.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-4 text-lg">
          <Link href="/guide/get-started/quick-start" className={goldButtonClass}>
            Quick start, about ten minutes
          </Link>
          <Link
            href="/guide"
            className="inline-flex min-h-12 items-center underline underline-offset-[0.2em] hover:decoration-2"
          >
            Read the guide
          </Link>
        </div>
      </LeafReading>

      <FollowReading />
    </main>
  );
}
