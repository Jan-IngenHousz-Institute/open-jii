import { migrate } from "drizzle-orm/postgres-js/migrator";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

import { testDatabase } from "../testing/database.ts";
import * as s from "./schema.ts";

it("backfills fixed proposal line roles and physical kit roles without changing existing requests or custody", async () => {
  const folder = await mkdtemp(join(tmpdir(), "proposal-kit-upgrade-"));
  let store: Awaited<ReturnType<typeof testDatabase>> | undefined;
  try {
    await cp("drizzle", folder, { recursive: true });
    const journal = JSON.parse(await readFile(join(folder, "meta/_journal.json"), "utf8"));
    journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx < 13);
    await writeFile(join(folder, "meta/_journal.json"), JSON.stringify(journal));
    store = await testDatabase(2, false, folder);
    await store.client`insert into "user" (id,name,email) values ('upgrade-researcher','Researcher','upgrade@example.invalid')`;
    const types =
      await store.client`insert into asset_types (key,name,label_prefix) values ('ambyte','Ambyte','AMY'),('ambit','Ambit','AMB'),('battery_pack','Battery','BAT'),('alternate_gateway','Existing gateway','GWY') returning id,key`;
    const gateway = types.find((row) => row.key === "alternate_gateway");
    const ambit = types.find((row) => row.key === "ambit");
    if (!gateway || !ambit) throw new Error("Type fixture missing");
    await store.client`insert into kit_rules (key,sort_order,settings,condition,count_role,requires_continuous,item_kind,asset_type_key,basis,quantity,reason) values ('rule_2',2,'["field"]','continuous','ambyte',true,'asset_type','alternate_gateway','ambyte_capacity',1,'Existing gateway rule')`;
    const [proposal] =
      await store.client`insert into proposals (reference,requester_user_id,title,aim,setting,measure,suggestion_parameters) values ('P-0042','upgrade-researcher','Existing draft','Test migration','field','continuous','{}') returning id`;
    const [site] =
      await store.client`insert into proposal_sites (proposal_id,key,name,place,plots,continuous_plots,spot_people,mains_nearby,internet,mobile,exposed,shaded) values (${proposal.id},'north','North','Field',4,4,0,true,'none','good',true,false) returning id`;
    await store.client`insert into proposal_lines (proposal_id,site_id,item_kind,type_id,item_name,suggested_quantity,requested_quantity,researcher_reason,rule_keys) values (${proposal.id},${site.id},'asset_type',${gateway.id},'Existing gateway',1,2,'Second gateway','["rule_2"]'),(${proposal.id},${site.id},'asset_type',${ambit.id},'Ambit',4,4,'','["rule_1"]')`;
    const [person] =
      await store.client`insert into people (name,user_id) values ('Existing borrower','upgrade-researcher') returning id`;
    const [location] =
      await store.client`insert into locations (name,address,kind) values ('Existing field','Field station','field_site') returning id`;
    const [request] =
      await store.client`insert into requests (requester_person_id,type_id,quantity,location_id,starts_at,ends_at,status) values (${person.id},${gateway.id},1,${location.id},now(),now()+interval '7 days','fulfilled') returning id`;
    const [asset] =
      await store.client`insert into assets (asset_tag,type_id,serial_number,status) values ('GWY-0044',${gateway.id},'existing-gateway-44','deployed') returning id`;
    await store.client`insert into allocations (asset_id,person_id,location_id,starts_at,expected_end_at,status,request_id,created_by) values (${asset.id},${person.id},${location.id},now(),now()+interval '7 days','active',${request.id},'upgrade-researcher')`;
    const custodyBefore = await store.client`select * from allocations`;
    const requestsBefore = await store.client`select * from requests`;
    const before =
      await store.client`select id,requested_quantity,researcher_reason,rule_keys from proposal_lines order by item_name`;
    await migrate(store.db, { migrationsFolder: "./drizzle" });
    expect(
      await store.client`select id,requested_quantity,researcher_reason,rule_keys from proposal_lines order by item_name`,
    ).toEqual(before);
    expect(await store.client`select * from allocations`).toEqual(custodyBefore);
    expect(await store.client`select * from requests`).toEqual(requestsBefore);
    const roles = Object.fromEntries(
      (await store.db.select().from(s.assetTypes)).map((type) => [type.key, type.kitRole]),
    );
    expect(roles).toEqual({
      ambyte: "gateway",
      ambit: "child",
      battery_pack: "child",
      alternate_gateway: "gateway",
    });
    const lines = await store.db.select().from(s.proposalLines);
    expect(lines.find((line) => line.typeId === gateway.id)?.countRole).toBe("ambyte");
    expect(lines.find((line) => line.typeId === ambit.id)?.countRole).toBe("ambit");
    expect(
      (await store.db.select().from(s.events)).filter(
        (event) => event.kind === "type_kit_role_changed",
      ),
    ).toHaveLength(4);
  } finally {
    await store?.dispose();
    await rm(folder, { recursive: true, force: true });
  }
});
