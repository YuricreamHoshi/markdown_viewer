import { describe, expect, it } from "vitest";
import { dirName, fileName, samePath } from "./paths";

describe("paths", () => {
  it("keeps Linux directories and file names on slash separators", () => {
    expect(dirName("/home/user/docs/guide.md")).toBe("/home/user/docs");
    expect(fileName("/home/user/docs/guide.md")).toBe("guide.md");
    expect(dirName("/guide.md")).toBe("/");
  });

  it("does not treat Linux paths as case-insensitive Windows paths", () => {
    expect(samePath("/home/user/Docs/a.md", "/home/user/docs/a.md")).toBe(false);
    expect(samePath("/home/user/docs/a.md", "/home/user/docs/./a.md")).toBe(true);
  });

  it("keeps a backslash that belongs to a Linux file name", () => {
    expect(fileName("/home/user/docs/notes\\draft.md")).toBe("notes\\draft.md");
    expect(dirName("/home/user/docs/notes\\draft.md")).toBe("/home/user/docs");
  });

  it("still compares Windows paths without regard to slash style or case", () => {
    expect(dirName("H:\\exp\\docs\\guide.md")).toBe("H:\\exp\\docs");
    expect(fileName("H:/exp/docs/guide.md")).toBe("guide.md");
    expect(samePath("H:\\exp\\Docs\\A.md", "h:/exp/docs/a.md")).toBe(true);
  });
});
