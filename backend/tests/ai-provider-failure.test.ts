import { beforeEach, describe, expect, it, vi } from "vitest";

// Bug #266: the AI provider is configured but the call fails (network, key, quota).
// The Daily Brief, Ask My Business and the follow-up draft must answer with the
// labelled automatic version instead of an error 500. Authorization and
// "not found" errors must still be reported as they are.
const state = vi.hoisted(() => ({
  project: { findMany: vi.fn(), findUnique: vi.fn() },
  activity: { findMany: vi.fn() },
  create: vi.fn(),
}));
vi.mock("../src/lib/env", () => ({
  aiConfigured: true,
  env: { AI_BASE_URL: "http://provider.invalid/v1", AI_MODEL_ID: "test-model", AI_API_KEY: "test-key" },
}));
vi.mock("../src/lib/prisma", () => ({ prisma: state }));
// The provider is down: every model call rejects.
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create: state.create } };
  },
}));
import { buildDailyBrief, draftFollowUpEmail, runQuery } from "../src/modules/ai/ai.service";

const project = {
  id: "project-1",
  projectName: "Office Furniture",
  status: "SHIPPING" as const,
  customer: { name: "Private Customer", contactName: "Customer Contact" },
  supplier: { name: "Public Supplier", contactName: "Supplier Contact" },
  owner: { id: "user-1", name: "Owner" },
  financial: {
    estimatedRevenue: 200, actualRevenue: 200, customerPaid: 0,
    estimatedCost: 80, actualCost: 80, supplierPaid: 0,
    currency: "USD",
  },
  expenses: [],
  dueDate: new Date(Date.now() - 86400000),
  nextAction: "confirm delivery",
};
const admin = { id: "admin", name: "Admin", role: "ADMIN" as const };

describe("AI provider configured but failing (Bug #266)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.create.mockRejectedValue(new Error("provider unreachable"));
    state.project.findMany.mockResolvedValue([project]);
    state.project.findUnique.mockResolvedValue(project);
    state.activity.findMany.mockResolvedValue([]);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("Daily Brief falls back to the labelled automatic text", async () => {
    const response = await buildDailyBrief(admin);
    expect(state.create).toHaveBeenCalled(); // the provider really was tried
    expect(response.brief).toContain("AI provider unavailable");
    expect(response.brief).toContain("Office Furniture");
  });

  it("Ask My Business falls back to the labelled project search", async () => {
    const response = await runQuery("Show me all overdue projects", admin);
    expect(state.create).toHaveBeenCalled();
    expect(response.answer).toContain("AI provider unavailable");
    expect(response.answer).toContain("Office Furniture");
  });

  it("Follow-up draft falls back to the written template", async () => {
    const draft = await draftFollowUpEmail("project-1", undefined, admin);
    expect(state.create).toHaveBeenCalled();
    expect(draft.body).toContain("Office Furniture");
  });

  it("still reports an unknown project as 404 (not hidden by the fallback)", async () => {
    state.project.findUnique.mockResolvedValue(null);
    await expect(draftFollowUpEmail("missing", undefined, admin)).rejects.toMatchObject({ statusCode: 404 });
  });
});
