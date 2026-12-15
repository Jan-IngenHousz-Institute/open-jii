"use client";

import { z } from "zod";

import { zCalibrationFamily } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { zVisibility } from "@repo/api/domains/visibility/visibility.schema";
import { zListSort } from "@repo/api/shared/listing";

import { useListUrlState } from "../../useListUrlState";

const filters = { family: zCalibrationFamily, visibility: zVisibility };
const sort = zListSort(z.enum(["name", "family", "visibility", "updated"]));

export type CalibrationListSort = z.infer<typeof sort>[number];

export function useCalibrationDefinitionListState() {
  const list = useListUrlState({ searchKey: "q", filters, sort });
  return { ...list, filterShape: filters };
}
