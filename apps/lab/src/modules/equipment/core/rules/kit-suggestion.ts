import {
  defaultKitParameters,
  defaultKitRules,
  kitParametersSchema,
  kitRuleSetSchema,
} from "../models/kit-rule.ts";
import type { KitNotice, KitParameters, KitRule, KitSuggestion } from "../models/kit-rule.ts";
import type { ProposalAnswers } from "../models/proposal.ts";
import { proposalAnswers } from "../models/proposal.ts";
import { loanDays } from "./proposal-loan.ts";
export function suggestKit(
  input: ProposalAnswers,
  rules: KitRule[] = defaultKitRules,
  parameters: KitParameters = defaultKitParameters,
) {
  const answers = proposalAnswers.parse(input);
  const params = kitParametersSchema.parse(parameters);
  const configured = kitRuleSetSchema
    .parse(rules)
    .filter((row) => row.active)
    .sort((a, b) => a.order - b.order || a.key.localeCompare(b.key));
  const days = loanDays(answers.collectOn, answers.returnBy);
  const lines: KitSuggestion[] = [];
  const notices: KitNotice[] = [];
  for (const site of answers.sites) {
    const continuous = ["continuous", "both"].includes(answers.measure) && site.continuousPlots > 0;
    const spot = ["spot", "both"].includes(answers.measure);
    const mobileInternet = site.internet === "none" && site.mobile !== "none";
    const matches: Record<KitRule["condition"], boolean> = {
      always: true,
      continuous,
      spot,
      no_internet: site.internet === "none",
      no_mains: !site.mainsNearby,
      long_sunny: !site.mainsNearby && days > params.batteryDays && !site.shaded,
      long_shaded: !site.mainsNearby && days > params.batteryDays && site.shaded,
      mobile_internet: mobileInternet,
      router_power: mobileInternet && !site.mainsNearby,
      offline: site.internet === "none" && site.mobile === "none",
      exposed: site.exposed,
      long_field: days > params.spareAfterDays,
      other: !!answers.otherMeasurement.trim(),
    };

    const quantities = {
      per_site: 1,
      per_ambyte: 0,
      per_continuous_plot: continuous ? site.continuousPlots : 0,
      per_person: Math.max(1, site.spotPeople),
      ambyte_capacity: 0,
      router_battery: 0,
    };
    let primaryAmbits = 0;
    let routers = 0;
    const stage = (row: KitRule) => ({ ambit: 0, ambyte: 1, router: 2, none: 3 })[row.countRole];
    // Evaluate dependencies from emitted quantities: primary Ambits, gateways, routers, accessories.
    // Field spares do not contribute to gateway capacity.
    for (const row of [...configured].sort(
      (a, b) => stage(a) - stage(b) || a.order - b.order || a.key.localeCompare(b.key),
    )) {
      if (
        !row.settings.includes(answers.setting) ||
        (row.requiresContinuous && !continuous) ||
        !matches[row.condition] ||
        (row.condition === "router_power" && routers === 0)
      )
        continue;
      const reason = row.reason.replace(
        /\{(ambitsPerAmbyte|batteryDays|spareAfterDays|mainsDistanceMetres|routerBatteryQuantity)\}/g,
        (_, key: keyof KitParameters) => String(params[key]),
      );
      if (row.itemKind === "notice" || row.itemKind === "flag") {
        notices.push({
          siteKey: site.key,
          ruleKey: row.key,
          reason,
          team: row.itemKind === "flag",
        });
        continue;
      }
      const basis = quantities[row.basis];
      const quantity = basis * row.quantity;
      if (!quantity || !row.itemKey) continue;
      if (quantity > 10000)
        throw new Error("The suggested quantity exceeds 10,000. Ask the team to review the scale.");
      if (row.countRole === "ambit") {
        primaryAmbits += quantity;
        quantities.ambyte_capacity = Math.ceil(primaryAmbits / params.ambitsPerAmbyte);
      }
      if (row.countRole === "ambyte") quantities.per_ambyte += quantity;
      if (row.countRole === "router") {
        routers += quantity;
        quantities.router_battery = routers * params.routerBatteryQuantity;
      }
      const existing = lines.find(
        (line) =>
          line.siteKey === site.key &&
          line.itemKind === row.itemKind &&
          line.itemKey === row.itemKey,
      );
      if (existing) {
        existing.quantity += quantity;
        existing.reasons.push(reason);
        existing.ruleKeys.push(row.key);
        if (existing.quantity > 10000)
          throw new Error(
            "The suggested quantity exceeds 10,000. Ask the team to review the scale.",
          );
      } else
        lines.push({
          siteKey: site.key,
          itemKind: row.itemKind,
          itemKey: row.itemKey,
          quantity,
          reasons: [reason],
          ruleKeys: [row.key],
        });
    }
  }
  const order = new Map(configured.map((row, index) => [row.key, index]));
  const siteOrder = new Map(answers.sites.map((site, index) => [site.key, index]));
  lines.sort(
    (a, b) =>
      (siteOrder.get(a.siteKey) ?? 0) - (siteOrder.get(b.siteKey) ?? 0) ||
      Math.min(...a.ruleKeys.map((key) => order.get(key) ?? 0)) -
        Math.min(...b.ruleKeys.map((key) => order.get(key) ?? 0)),
  );
  notices.sort(
    (a, b) =>
      (siteOrder.get(a.siteKey) ?? 0) - (siteOrder.get(b.siteKey) ?? 0) ||
      (order.get(a.ruleKey) ?? 0) - (order.get(b.ruleKey) ?? 0),
  );
  return { lines, notices, parameters: { ...params }, loanDays: days };
}
