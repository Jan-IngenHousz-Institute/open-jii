/**
 * Semantic release configuration for Lab app
 * Tag format: lab-vX.Y.Z
 */
import {
  analyzeCommits,
  fail,
  generateNotes,
  success,
} from "@open-jii/release-tools/monorepo-deps.js";

import baseConfig from "../../.releaserc.js";
import { verifyConditions } from "./scripts/release-baseline.mjs";

export default {
  ...baseConfig,
  tagFormat: "lab-v${version}",
  analyzeCommits,
  generateNotes,
  success,
  fail,
  plugins: [
    { verifyConditions },
    ...baseConfig.plugins,
    [
      "@semantic-release/exec",
      {
        // Generate release summary JSON using POSIX sh and semantic-release env vars
        prepareCmd:
          'printf \'%s\' "$SEMANTIC_RELEASE_NEXT_RELEASE_NOTES" | jq -Rs --arg app "lab" --arg version "$SEMANTIC_RELEASE_NEXT_RELEASE_VERSION" --arg tag "lab-v$SEMANTIC_RELEASE_NEXT_RELEASE_VERSION" \'{app: $app, version: $version, tag: $tag, changelog: .}\' > ../../release-summary-lab.json',
      },
    ],
  ],
};
