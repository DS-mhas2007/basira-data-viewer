import { afterEach, describe, expect, it, vi } from "vitest";
import { duckdb, type TableInfo } from "../duckdb-service";
import { profileDataset } from "../profile";

const tableInfo: TableInfo = {
  table: "data",
  rowCount: 2,
  schema: [{ name: "amount", type: "DOUBLE" }],
};

describe("profileDataset numeric columns", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("omits an all-null numeric column instead of reporting zero-valued statistics", async () => {
    vi.spyOn(duckdb, "runSelect").mockResolvedValue([
      { mn: null, mx: null, av: null, md: null, nulls: 2 },
    ]);

    await expect(profileDataset(tableInfo)).resolves.toEqual({
      rowCount: 2,
      cards: [],
    });
  });

  it("keeps valid statistics when a numeric column contains some nulls", async () => {
    vi.spyOn(duckdb, "runSelect")
      .mockResolvedValueOnce([{ mn: 2, mx: 4, av: 3, md: 3, nulls: 1 }])
      .mockResolvedValueOnce([
        { b: 0, n: 1 },
        { b: 7, n: 1 },
      ]);

    await expect(profileDataset(tableInfo)).resolves.toMatchObject({
      rowCount: 2,
      cards: [
        {
          kind: "numeric",
          min: 2,
          max: 4,
          avg: 3,
          median: 3,
          nulls: 1,
        },
      ],
    });
  });
});
