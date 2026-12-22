export { TabStack as default } from "~/shared/composition/tab-stack";

// The page each tab starts on. A shared page opened from a link lands on top of
// it, so back always leads to the tab's own first page.
export const unstable_settings = {
  home: { anchor: "index" },
  measure: { anchor: "measure" },
  recent: { anchor: "recent-measurements" },
  profile: { anchor: "profile" },
};
