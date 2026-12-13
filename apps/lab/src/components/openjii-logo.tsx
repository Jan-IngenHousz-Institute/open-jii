export function OpenJiiLogo({ gold = false }: { gold?: boolean }) {
  return (
    <span className="block h-7 shrink-0">
      <img
        src="/brand/openjii-horizontal.svg"
        alt="openJII"
        width={170}
        height={50}
        className={gold ? "hidden" : "h-7 w-auto dark:hidden"}
      />
      <img
        src="/brand/openjii-yellow.png"
        alt="openJII"
        width={170}
        height={50}
        className={gold ? "h-7 w-auto" : "hidden h-7 w-auto dark:block"}
      />
    </span>
  );
}
