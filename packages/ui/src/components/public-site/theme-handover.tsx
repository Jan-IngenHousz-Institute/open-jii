/**
 * Runs in the browser as text, so it uses nothing from outside. The website and the documentation
 * have an address each, and a browser keeps the choice of light or dark for one address only. A link
 * from one to the other therefore carries it, and the page it leads to takes it out of the address.
 * It takes the choice only from a visitor who comes from one of our own sites, so that no one
 * else's link can change what they chose.
 */
export function handOverTheme(from: string[], to: string[]) {
  const passed = /^theme=(light|dark)$/;
  const read = () => {
    try {
      return localStorage.getItem("theme");
    } catch {
      return null;
    }
  };

  const parts = location.search.slice(1).split("&");
  const isFromUs = from.some((site) => document.referrer.startsWith(site + "/"));
  const choice = isFromUs ? parts.find((part) => passed.test(part)) : undefined;
  if (choice) {
    try {
      localStorage.setItem("theme", choice.slice("theme=".length));
    } catch {
      // Without storage the page follows the system.
    }
    const rest = parts.filter((part) => !passed.test(part)).join("&");
    history.replaceState(
      history.state,
      "",
      location.pathname + (rest ? "?" + rest : "") + location.hash,
    );
  }

  const pass = ({ target }: Event) => {
    const link = target instanceof Element ? target.closest("a") : null;
    const theme = read();
    if (!link || !to.includes(link.origin) || (theme !== "light" && theme !== "dark")) return;
    const before = ["href", "rel", "referrerpolicy"].map(
      (name) => [name, link.getAttribute(name)] as const,
    );
    link.search = (link.search ? link.search + "&" : "?") + "theme=" + theme;
    // Our other site needs to see where the visitor comes from, though not from which page.
    link.setAttribute("referrerpolicy", "origin");
    if (link.relList.contains("noreferrer")) link.relList.replace("noreferrer", "noopener");
    // The browser has read the link by then. Whoever copies it gets it as it was.
    setTimeout(() => {
      for (const [name, value] of before) {
        if (value === null) link.removeAttribute(name);
        else link.setAttribute(name, value);
      }
    });
  };
  document.addEventListener("click", pass, true);
  document.addEventListener("auxclick", pass, true);
}

/**
 * Stands first in the body, before the script that applies the theme. `from` are the sites of ours
 * whose choice counts here, `to` those that links carry it to.
 */
export function ThemeHandover({ from = [], to = [] }: { from?: string[]; to?: string[] }) {
  const origins = [from, to].map((sites) =>
    JSON.stringify(sites.map((site) => new URL(site).origin)),
  );
  return (
    <script
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: `(${handOverTheme.toString()})(${origins.join(", ")})` }}
    />
  );
}
