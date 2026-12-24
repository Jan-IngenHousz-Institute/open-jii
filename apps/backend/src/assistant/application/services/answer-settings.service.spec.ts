import { Logger } from "@nestjs/common";

import { ErrorCodes } from "../../../common/utils/error-codes";
import { AnswerSettingsService } from "./answer-settings.service";

const DEFAULTS = { model: "gpt-6-1-terra", effort: "medium", dailyQuestions: 40 };

describe("AnswerSettingsService", () => {
  async function read(flag: { isEnabled: boolean; payload?: unknown }) {
    const logged = vi.spyOn(Logger.prototype, "error").mockReturnValue(undefined);
    const service = new AnswerSettingsService({
      isFeatureFlagEnabled: () => Promise.resolve(true),
      readEnvironmentFeatureFlag: () => Promise.resolve(flag),
    });
    const settings = await service.read();
    return { settings, logged: logged.mock.calls.map(([entry]) => entry as object) };
  }

  it("takes a complete payload", async () => {
    const payload = { model: "gpt-6-3-astra", effort: "high", dailyQuestions: 5 };
    expect(await read({ isEnabled: true, payload })).toEqual({
      settings: { isPaused: false, ...payload },
      logged: [],
    });
  });

  it("is paused while the flag is off, whatever the payload", async () => {
    const { settings, logged } = await read({ isEnabled: false, payload: { dailyQuestions: 5 } });
    expect(settings).toEqual({ isPaused: true, ...DEFAULTS });
    expect(logged).toEqual([]);
  });

  it.each([
    { payload: undefined, invalid: ["model", "effort", "dailyQuestions"] },
    { payload: "not an object", invalid: ["model", "effort", "dailyQuestions"] },
    { payload: { ...DEFAULTS, model: "some-other-model" }, invalid: ["model"] },
    { payload: { ...DEFAULTS, effort: "extreme" }, invalid: ["effort"] },
    { payload: { ...DEFAULTS, dailyQuestions: 0 }, invalid: ["dailyQuestions"] },
    { payload: { ...DEFAULTS, dailyQuestions: "40" }, invalid: ["dailyQuestions"] },
  ])("uses the default for $invalid and logs it", async ({ payload, invalid }) => {
    const { settings, logged } = await read({ isEnabled: true, payload });
    expect(settings).toEqual({ isPaused: false, ...DEFAULTS });
    expect(logged).toHaveLength(invalid.length);
    expect(logged).toMatchObject(
      invalid.map((setting) => ({ errorCode: ErrorCodes.ASSISTANT_SETTING_INVALID, setting })),
    );
  });

  it("keeps the valid values beside an invalid one", async () => {
    const payload = { model: "gpt-6-3-astra", effort: "extreme", dailyQuestions: 12 };
    const { settings } = await read({ isEnabled: true, payload });
    expect(settings).toMatchObject({
      model: "gpt-6-3-astra",
      effort: "medium",
      dailyQuestions: 12,
    });
  });
});
