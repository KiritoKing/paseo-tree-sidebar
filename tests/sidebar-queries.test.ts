import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import { visibleProjectBlocks, hiddenKeySet } from "../client/sidebar-visibility.ts";
import { sidebarSettingsSchema } from "../shared/sidebar-settings.ts";
import { createKeyedStore } from "../client/keyed-store.ts";
import * as perf from "../shared/sidebar-perf.ts";
import * as logic from "../shared/sidebar-logic.ts";
import * as status from "../shared/session-status.ts";
import * as trees from "../shared/tree.ts";
import * as workspaces from "../shared/workspace-tree.ts";
import * as activity from "../shared/workspace-activity.ts";
import { createReact, loadClient } from "./helpers/client-sandbox.ts";

test("adding a child chat leaves workspace indexes and the existing layout scan alone", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { react, mount } = createReact();
  const ref = (key: string) => ({ key, hostId: "local", id: key });
  let workspacesList = Array.from({ length: 175 }, (_, i) => ref("w" + i));
  let workspaceGroups = [{ key: "project\x1f-\x1f/repo", items: workspacesList }];
  let chats = [ref("root")];
  let agentGroups = [{ key: "w0\x1f-\x1fcodex\x1f/repo", items: chats }];
  const { useTreeData } = loadClient("client/sidebar/use-tree-data.ts", [], {
    react,
    modules: {
      "@getpaseo/plugin/client": {
        useAgents: ({ orderBy }: { orderBy?: unknown }) => orderBy ? chats : agentGroups,
        useWorkspaces: ({ orderBy }: { orderBy?: unknown }) => orderBy ? workspacesList : workspaceGroups,
        useProjects: () => [],
      },
      "../../shared/sidebar-perf": perf,
      "../../shared/sidebar-logic": logic,
      "../../shared/tree": trees,
      "../../shared/workspace-tree": workspaces,
      "../tree/context": { ROOT: "-" },
    },
  });
  let reads = 0;
  const workspaceLayout = () => ({
    focus() {}, close() {},
    get() { reads++; return { tabs: [] }; },
  });
  const { useWorkspaceTabs } = loadClient("client/sidebar/workspace-tabs.ts", [], {
    react: { ...react, useEffect: react.useMemo },
    modules: { "../keyed-store": { createKeyedStore, useKeyed: () => undefined } },
  });
  const harness = mount(() => {
    const data = useTreeData("local", new Map(), false);
    useWorkspaceTabs({ workspaceLayout, ownHost: "local", workspaceRefs: data.workspaceRefs });
    return data;
  }, null);
  t.mock.timers.tick(100);
  const initial = harness.tree();
  assert.equal(reads, 175);

  const child = ref("child");
  chats = [...chats, child];
  agentGroups = [...agentGroups, { key: "w0\x1froot\x1fclaude\x1f/repo/child\x1fdir", items: [child] }];
  const added = harness.update(null);
  t.mock.timers.tick(100);
  assert.equal(reads, 175);
  assert.equal(added.workspaceRefs, initial.workspaceRefs);
  assert.equal(added.workspaceProject, initial.workspaceProject);
  assert.equal(added.agentParent.get("child"), "root");
  assert.equal(added.agentProviders.get("root"), "codex");
  assert.equal(added.agentProviders.get("child"), "claude");
  assert.equal(added.agentWorkspace.get("child"), "w0");
  assert.equal(added.ownEntityCwds.get("child"), "/repo/child\x1fdir");

  workspacesList = [...workspacesList, ref("extra")];
  workspaceGroups = [{ ...workspaceGroups[0]!, items: workspacesList }];
  const expanded = harness.update(null);
  t.mock.timers.tick(100);
  assert.equal(reads, 175 + 176);
  assert.equal(expanded.workspaceProject.get("extra"), "project");
  assert.equal(expanded.agentRefs, added.agentRefs);
  assert.equal(expanded.agentWorkspace, added.agentWorkspace);
});

for (const hideBackgroundOnlyProjects of [true, false]) {
  test(`background membership churn preserves foreground indexes and layout scans (hide: ${hideBackgroundOnlyProjects})`, t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { react, mount } = createReact();
    const ref = (key: string, hostId = "local") => ({ key, hostId, id: key });
    const foreground = Array.from({ length: 175 }, (_, i) => ref("w" + i));
    const foregroundGroup = { key: "mixed\x1f-\x1f/repo", items: foreground };
    const bot = ref("bot");
    let workspaceGroups = [foregroundGroup, { key: "mixed", items: [bot] }];
    const projects = [ref("mixed"), ref("only"), ref("remote/only", "remote")];
    const blocks = projects.map(p => ({ projectKey: p.key }));
    const refs = new Map(projects.map(p => [p.key, p]));
    const empty: never[] = [];
    const { useTreeData } = loadClient("client/sidebar/use-tree-data.ts", [], {
      react,
      modules: {
        "@getpaseo/plugin/client": {
          useAgents: () => empty,
          useWorkspaces: ({ orderBy }: { orderBy?: unknown }) => orderBy ? foreground : workspaceGroups,
          useProjects: () => empty,
        },
        "../../shared/sidebar-perf": perf,
        "../../shared/sidebar-logic": logic,
        "../../shared/tree": trees,
        "../../shared/workspace-tree": workspaces,
        "../tree/context": { ROOT: "-" },
      },
    });
    let reads = 0;
    const workspaceLayout = () => ({
      focus() {}, close() {},
      get() { reads++; return { tabs: [] }; },
    });
    const { useWorkspaceTabs } = loadClient("client/sidebar/workspace-tabs.ts", [], {
      react: { ...react, useEffect: react.useMemo },
      modules: { "../keyed-store": { createKeyedStore, useKeyed: () => undefined } },
    });
    const harness = mount(() => {
      const data = useTreeData("local", new Map(), false);
      useWorkspaceTabs({ workspaceLayout, ownHost: "local", workspaceRefs: data.workspaceRefs });
      return { ...data, shown: visibleProjectBlocks(blocks, refs, new Set(), undefined,
        hideBackgroundOnlyProjects ? data.backgroundOnlyProjects : undefined) };
    }, null);
    t.mock.timers.tick(100);
    const initial = harness.tree();
    assert.equal(reads, 175);
    const unchangedForeground = () => {
      const next = harness.update(null);
      t.mock.timers.tick(100);
      assert.equal(reads, 175);
      assert.equal(next.workspaceRefs, initial.workspaceRefs);
      assert.equal(next.workspaceProject, initial.workspaceProject);
      assert.equal(next.workspaceDirs, initial.workspaceDirs);
      assert.equal(next.ownEntityCwds, initial.ownEntityCwds);
      assert.equal(next.tree, initial.tree);
      return next;
    };

    // SDK group sharing reuses the foreground group when background membership changes.
    workspaceGroups = [foregroundGroup, { key: "mixed", items: [bot, ref("bot2")] }];
    assert.equal(unchangedForeground().backgroundOnlyProjects, initial.backgroundOnlyProjects);
    workspaceGroups = [foregroundGroup];
    assert.equal(unchangedForeground().backgroundOnlyProjects, initial.backgroundOnlyProjects);

    workspaceGroups = [foregroundGroup, { key: "only", items: [bot] }];
    const hidden = unchangedForeground();
    assert.deepEqual([...hidden.backgroundOnlyProjects], ["only"]);
    assert.deepEqual(hidden.shown, hideBackgroundOnlyProjects ? [blocks[0], blocks[2]] : blocks);
    workspaceGroups = [foregroundGroup, { key: "only", items: [bot, ref("bot2")] }];
    assert.equal(unchangedForeground().backgroundOnlyProjects, hidden.backgroundOnlyProjects);
    workspaceGroups = [foregroundGroup];
    assert.deepEqual(unchangedForeground().shown, blocks);
  });
}

test("the native fallback groups only actionable workspace states before building the index", () => {
  const { react, mount } = createReact();
  const { visibleWorkspace } = loadClient("client/sidebar/use-tree-data.ts");
  const grouped: string[] = [];
  const { useSessionStatus } = loadClient("client/sidebar/use-session-status.ts", [], {
    react,
    modules: {
      "./use-tree-data": { visibleWorkspace },
      "@getpaseo/plugin/client": {
        useAgents: () => [],
        useWorkspaces: ({ where, groupBy }: {
          where(w: Partial<PluginWorkspaceSnapshot>): boolean;
          groupBy(w: Partial<PluginWorkspaceSnapshot>): string;
        }) => {
          const rows: Partial<PluginWorkspaceSnapshot>[] = [
            { indicator: "done" }, { indicator: "attention" }, { indicator: "running" },
            { indicator: "waiting" }, { indicator: "failed" }, { indicator: "needs_input" },
            { indicator: "running", background: true }, { indicator: "waiting", archivingAt: "now" },
          ];
          return rows.filter(where).map(w => {
            const key = groupBy(w);
            grouped.push(key);
            return { key, items: [{ key }] };
          });
        },
      },
      "../../shared/session-status": status,
      "../../shared/sidebar-perf": perf,
      "../../shared/workspace-activity": activity,
      "../agent-activity": { useAgentActivity: () => new Map() },
    },
  });
  const { native } = mount(() => useSessionStatus([], new Map(), new Set()), null).tree();
  assert.deepEqual(grouped, ["running", "waiting", "failed", "needs_input"]);
  assert.deepEqual([...native.keys()], grouped);
});

test("one status pass separates active turns from per-host subagent lookups", () => {
  const { react, mount } = createReact();
  const group = (state: "running" | "idle" | "error", hostId: string, id: string) => ({
    key: status.agentStatusKey({
      status: state, parentAgent: null, lastActivityAt: "", requiresAttention: false, attentionReason: null,
    }),
    items: [{ key: hostId + "/" + id, hostId, id }],
  });
  const { useSessionStatus } = loadClient("client/sidebar/use-session-status.ts", [], {
    react,
    modules: {
      "@getpaseo/plugin/client": {
        useAgents: () => [group("running", "local", "a"), group("error", "remote", "a"), group("idle", "local", "b")],
        useWorkspaces: () => [],
      },
      "../../shared/session-status": status,
      "../../shared/sidebar-perf": perf,
      "../../shared/workspace-activity": activity,
      "../agent-activity": { useAgentActivity: () => new Map() },
    },
  });
  const result = mount(() => useSessionStatus([], new Map(), new Set(["local", "remote"])), null).tree();
  assert.deepEqual([...result.activeTurns], ["local/a"]);
  assert.deepEqual([...result.subagentCandidates.get("local")], ["a"]);
  assert.deepEqual([...result.subagentCandidates.get("remote")], ["a"]);
});

function workspaceFixture() {
  const { react, mount } = createReact();
  const ref = (key: string, hostId = "local") => ({ key, hostId, id: key });
  const localOrphan = ref("orphan-local", "local");
  const remoteOrphan = ref("orphan-remote", "remote");
  const owned = ref("owned", "local");
  const chat = ref("chat-orphan", "local");
  const rows = [
    { ref: localOrphan, project: null, parentAgent: null, directory: "/tmp/orphan-local", background: false, archivingAt: null },
    { ref: remoteOrphan, project: null, parentAgent: null, directory: "/tmp/orphan-remote", background: false, archivingAt: null },
    { ref: owned, project: ref("proj", "local"), parentAgent: null, directory: "/repo", background: false, archivingAt: null },
  ] as unknown as PluginWorkspaceSnapshot[];
  const agentRows = [
    { ref: chat, workspace: localOrphan, parentAgent: null, provider: "codex", cwd: "/tmp/orphan-local", background: false, createdAt: "2026-12-21T00:00:00Z" },
  ];
  const { useTreeData } = loadClient("client/sidebar/use-tree-data.ts", [], {
    react,
    modules: {
      "@getpaseo/plugin/client": {
        useAgents: ({ where, orderBy, groupBy }: {
          where: (a: (typeof agentRows)[number]) => boolean;
          orderBy?: unknown;
          groupBy?: (a: (typeof agentRows)[number]) => string;
        }) => {
          const matched = agentRows.filter(where);
          if (orderBy) return matched.map((a) => a.ref);
          const groups = new Map<string, ReturnType<typeof ref>[]>();
          for (const a of matched) {
            const key = groupBy!(a);
            const items = groups.get(key);
            if (items) items.push(a.ref);
            else groups.set(key, [a.ref]);
          }
          return [...groups.entries()].map(([key, items]) => ({ key, items }));
        },
        useWorkspaces: ({ where, orderBy, groupBy }: {
          where: (w: PluginWorkspaceSnapshot) => boolean;
          orderBy?: unknown;
          groupBy?: (w: PluginWorkspaceSnapshot) => string;
        }) => {
          const matched = rows.filter(where);
          if (orderBy) return matched.map((w) => w.ref);
          const groups = new Map<string, ReturnType<typeof ref>[]>();
          for (const w of matched) {
            const key = groupBy!(w);
            const items = groups.get(key);
            if (items) items.push(w.ref);
            else groups.set(key, [w.ref]);
          }
          return [...groups.entries()].map(([key, items]) => ({ key, items }));
        },
        useProjects: () => [],
      },
      "../../shared/sidebar-perf": perf,
      "../../shared/sidebar-logic": logic,
      "../../shared/tree": trees,
      "../../shared/workspace-tree": workspaces,
      "../tree/context": { ROOT: "-" },
    },
  });
  const harness = mount(() => useTreeData("local", new Map(), false), null);
  return { harness, rows, ref };
}

test("workspaces without a project group into per-host synthetic no-project blocks", () => {
  const data = workspaceFixture().harness.tree();
  assert.equal(data.workspaceProject.get("orphan-local"), trees.noProjectKey("local"));
  assert.equal(data.workspaceProject.get("orphan-remote"), trees.noProjectKey("remote"));
  assert.equal(data.workspaceProject.get("owned"), "proj");
  assert.deepEqual(
    data.tree.map((p: { projectKey: string }) => p.projectKey),
    [trees.noProjectKey("local"), trees.noProjectKey("remote"), "proj"],
  );
  assert.deepEqual(data.tree[0].roots.map((n: { key: string; agentKey: string | null }) => [n.key, n.agentKey]), [["orphan-local", "chat-orphan"]]);
  assert.deepEqual(data.tree[1].idle.map((n: { key: string }) => n.key), ["orphan-remote"]);
  assert.deepEqual(data.tree[2].idle.map((n: { key: string }) => n.key), ["owned"]);
});

test("background-only projects disappear independently of manual hiding", () => {
  const { harness, rows, ref } = workspaceFixture();
  const project = (key: string, host?: string) => ({ ...ref(key, host), kind: "project" as const });
  const workspace = (key: string, host?: string) => ({ ...ref(key, host), kind: "workspace" as const });
  const local = project("local/tools");
  const remote = { ...project("remote/tools", "remote"), id: local.id };
  const mixed = project("proj");
  const empty = project("empty");
  const projects = [local, remote, mixed, empty, project("truly-empty")];
  const refs = new Map(projects.map(p => [p.key, p]));
  const blocks = projects.map(p => ({ projectKey: p.key }));
  const background = { ...rows[2]!, ref: workspace("bot"), project: local, background: true };
  rows.push(background, { ...background, ref: workspace("other"), project: mixed },
    { ...rows[0]!, ref: workspace("orphan"), background: true },
    { ...background, ref: workspace("archiving"), project: empty, archivingAt: "2026-12-20T00:00:00Z" },
    { ...background, ref: workspace("remote/ws", "remote"), project: remote, background: false });
  const data = harness.update(null);
  assert.deepEqual([...data.backgroundOnlyProjects], [local.key]);
  assert.equal(data.workspaceRefs.has("bot"), false);
  assert.equal(data.workspaceRefs.has("orphan"), false);
  const shown = (settings: unknown) => visibleProjectBlocks(blocks, refs, new Set(), undefined,
    sidebarSettingsSchema.parse(settings).hideBackgroundOnlyProjects ? data.backgroundOnlyProjects : undefined);
  assert.deepEqual(shown({}), blocks.slice(1));
  assert.deepEqual(shown({ hideBackgroundOnlyProjects: false }), blocks);

  rows.push({ ...background, ref: workspace("interactive"), background: false });
  const restored = harness.update(null).backgroundOnlyProjects;
  assert.equal(restored.size, 0);
  assert.deepEqual(visibleProjectBlocks(blocks, refs, new Set(), undefined, restored), blocks);
  const manual = hiddenKeySet([{ hostId: local.hostId, projectId: local.id }]);
  assert.deepEqual(visibleProjectBlocks(blocks, refs, manual, undefined, restored), blocks.slice(1));
  rows.pop();
  assert.deepEqual([...harness.update(null).backgroundOnlyProjects], [local.key]);
  background.archivingAt = "2026-12-21T00:00:00Z";
  assert.equal(harness.update(null).backgroundOnlyProjects.size, 0);
});
