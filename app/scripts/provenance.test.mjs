import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NtExecutable, NtExecutableResource, Resource } from "resedit";
import { describe, expect, it } from "vitest";
import provenance from "./provenance.cjs";

const { appendNsisVersionKeys, embedClaimsInPe, parseProvenanceRepo, provenanceClaimsFromEnv } = provenance;

function createSyntheticPeWithVersionInfo(filePath) {
  const exe = NtExecutable.createEmpty(false, false);
  const res = NtExecutableResource.from(exe);
  const vi = Resource.VersionInfo.createEmpty();
  vi.setStringValues({ lang: 1033, codepage: 1200 }, { ProductName: "bot-tavern" });
  vi.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  fs.writeFileSync(filePath, Buffer.from(exe.generate()));
}

describe("sigstore-shell provenance helpers", () => {
  it("omits claims when PROVENANCE_REPO is unset", () => {
    expect(provenanceClaimsFromEnv({}, "app-1.0.0-setup.exe")).toBeNull();
    expect(provenanceClaimsFromEnv({ PROVENANCE_REPO: "   " }, "app-1.0.0-setup.exe")).toBeNull();
  });

  it("validates owner/repo and builds ProvenanceBundle when RELEASE_VERSION is set", () => {
    expect(() => parseProvenanceRepo("not-a-repo")).toThrow();
    expect(() => parseProvenanceRepo("a/b/c")).toThrow();
    expect(() => parseProvenanceRepo(`${"a".repeat(255)}/b`)).toThrow();
    expect(provenanceClaimsFromEnv({ PROVENANCE_REPO: "non7top/bot-tavern" }, "bot-tavern-0.7.0-setup.exe")).toEqual({
      CompanyName: "non7top/bot-tavern",
      ProvenanceRepo: "non7top/bot-tavern",
    });
    expect(
      provenanceClaimsFromEnv(
        { PROVENANCE_REPO: "non7top/bot-tavern", RELEASE_VERSION: "v0.7.0" },
        "bot-tavern-0.7.0-setup.exe",
      ),
    ).toEqual({
      CompanyName: "non7top/bot-tavern",
      ProvenanceRepo: "non7top/bot-tavern",
      ProvenanceBundle:
        "https://github.com/non7top/bot-tavern/releases/download/v0.7.0/bot-tavern-0.7.0-setup.exe.cosign.bundle",
    });
  });

  it("appends VIAddVersionKey entries for NSIS setup and portable targets", () => {
    const commands = {
      OutFile: '"/app/app/release/bot-tavern-0.7.0-portable.exe"',
      VIAddVersionKey: ['/LANG=1033 ProductName "bot-tavern"'],
    };
    expect(
      appendNsisVersionKeys(commands, { PROVENANCE_REPO: "non7top/bot-tavern", RELEASE_VERSION: "0.7.0" }),
    ).toBe(true);
    expect(commands.VIAddVersionKey).toEqual([
      '/LANG=1033 ProductName "bot-tavern"',
      '/LANG=1033 CompanyName "non7top/bot-tavern"',
      '/LANG=1033 ProvenanceRepo "non7top/bot-tavern"',
      '/LANG=1033 ProvenanceBundle "https://github.com/non7top/bot-tavern/releases/download/v0.7.0/bot-tavern-0.7.0-portable.exe.cosign.bundle"',
    ]);
  });

  it("embeds ProvenanceRepo into a PE VS_VERSIONINFO resource", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-tavern-pe-"));
    const exePath = path.join(tmpDir, "bot-tavern.exe");
    try {
      createSyntheticPeWithVersionInfo(exePath);
      embedClaimsInPe(exePath, { CompanyName: "non7top/bot-tavern", ProvenanceRepo: "non7top/bot-tavern" });
      const executable = NtExecutable.from(fs.readFileSync(exePath));
      const resources = NtExecutableResource.from(executable);
      const [versionInfo] = Resource.VersionInfo.fromEntries(resources.entries);
      const [language] = versionInfo.getAllLanguagesForStringValues();
      const strings = versionInfo.getStringValues(language);
      expect(strings.ProductName).toBe("bot-tavern");
      expect(strings.CompanyName).toBe("non7top/bot-tavern");
      expect(strings.ProvenanceRepo).toBe("non7top/bot-tavern");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
