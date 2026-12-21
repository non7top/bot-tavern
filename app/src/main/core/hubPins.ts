import fs from "node:fs";
import path from "node:path";

const keyOf = (host: string, port: number) => `${host}:${port}`;

/** The hub public key trusted for each address. Public data, so it is kept as plain text. */
export class HubPins {
  constructor(private readonly file: string) {}

  private read(): Record<string, string> {
    try {
      return JSON.parse(fs.readFileSync(this.file, "utf-8")) as Record<string, string>;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return {};
      }
      throw new Error(`cannot read ${this.file}: ${(error as Error).message}`);
    }
  }

  get(host: string, port: number): string | undefined {
    return this.read()[keyOf(host, port)];
  }

  put(host: string, port: number, hubKey: string): void {
    const all = this.read();
    all[keyOf(host, port)] = hubKey;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(all, null, 2)}\n`);
    fs.renameSync(tmp, this.file);
  }
}
