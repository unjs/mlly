import { describe, expect, it } from "vitest";
import { lookupNodeModuleSubpath } from "../src";

const fixture = new URL(
  "fixture/package/node_modules/conditional-subpaths/",
  import.meta.url,
);
const cases = [
  ["shared.mjs", ["node", "import"], "./node"],
  ["shared.mjs", ["browser"], "./browser"],
  ["shared.mjs", [], "./shared.mjs"],
  ["required.cjs", ["node", "require"], "./node"],
  ["node-default.mjs", [], "./node"],
  ["development.mjs", ["import", "development"], "./ordered"],
  ["imported.mjs", ["import", "development"], "./imported.mjs"],
  ["ordered-default.mjs", ["import"], "./ordered-default.mjs"],
  ["ordered-default.mjs", [], "./ordered"],
  ["worker.mjs", ["browser", "worker"], "./nested"],
  ["nested-default.mjs", ["browser"], "./nested"],
  ["array-browser.mjs", ["browser", "node"], "./array"],
  ["array-node.mjs", ["node"], "./array"],
  ["array-node.mjs", ["browser", "node"], "./array-node.mjs"],
  ["array-default.mjs", [], "./array"],
  ["bare.mjs", [], "./bare"],
  ["after-null.mjs", [], "./array-with-null"],
  ["empty-array-default.mjs", ["browser"], "./empty-array-default.mjs"],
  ["empty-array-default.mjs", [], "./empty-array"],
  ["array-branch-default.mjs", ["browser"], "./array-branch"],
  ["array-branch-default.mjs", [], "./array-branch"],
  ["null-array-default.mjs", ["browser"], "./null-array-default.mjs"],
  ["null-array-default.mjs", [], "./null-array-branch"],
  ["null-array-worker.mjs", ["browser", "worker"], "./null-array-branch"],
  ["after-empty-array.mjs", [], "./empty-nested-array"],
  ["unmatched.mjs", [], "./unmatched.mjs"],
  ["inactive.mjs", ["node"], "./active"],
] as const;

describe("lookupNodeModuleSubpath conditions", () => {
  for (const [file, conditions, expected] of cases) {
    it(`${file} with ${JSON.stringify(conditions)}`, async () => {
      expect(
        await lookupNodeModuleSubpath(new URL(file, fixture).href, {
          conditions: [...conditions],
        }),
      ).toBe(expected);
    });
  }

  it("does not fall through a selected null condition", async () => {
    const path = new URL("../conditional-blocked/blocked-default.mjs", fixture)
      .href;
    expect(
      await lookupNodeModuleSubpath(path, { conditions: ["browser"] }),
    ).toBe("./blocked-default.mjs");
    expect(await lookupNodeModuleSubpath(path, { conditions: [] })).toBe("./");
  });

  it("does not match an inactive root export without a default", async () => {
    const path = new URL("../conditional-only/browser.mjs", fixture).href;
    expect(await lookupNodeModuleSubpath(path, { conditions: [] })).toBe(
      "./browser.mjs",
    );
    expect(
      await lookupNodeModuleSubpath(path, { conditions: ["browser"] }),
    ).toBe("./");
  });

  it("selects root condition exports", async () => {
    const path = new URL(
      "fixture/package/node_modules/postgres/src/index.js",
      import.meta.url,
    ).href;
    expect(
      await lookupNodeModuleSubpath(path, { conditions: ["node", "import"] }),
    ).toBe("./");
    expect(await lookupNodeModuleSubpath(path, { conditions: [] })).toBe(
      "./src/index.js",
    );
  });

  it("keeps unfiltered lookup when conditions are omitted", async () => {
    const path = new URL(
      "fixture/package/node_modules/postgres/src/index.js",
      import.meta.url,
    ).href;
    expect(await lookupNodeModuleSubpath(path)).toBe("./");
    expect(
      await lookupNodeModuleSubpath(new URL("inactive.mjs", fixture).href),
    ).toBe("./inactive.mjs");
  });
});
