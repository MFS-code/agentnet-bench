import path from "node:path";
import { pathToFileURL } from "node:url";

if (!process.env.AGENTNET_ROOT) {
  throw new Error(
    "Set AGENTNET_ROOT to a built AgentNet checkout "
    + "(git clone https://github.com/MFS-code/agentnet-code && npm ci && npm run build)"
  );
}
const AGENTNET_ROOT = path.resolve(process.env.AGENTNET_ROOT);

function importDist(modulePath) {
  return import(pathToFileURL(path.join(AGENTNET_ROOT, "dist/src", modulePath)).href);
}

const [
  { buildAgentNetProject },
  runtime,
  { assembleLocalContextForZone },
  { loadOwnershipIndex },
  { AgentKnowledgeChatEngine }
] = await Promise.all([
  importDist("orchestration/build.js"),
  importDist("agents/runtime.js"),
  importDist("context/local.js"),
  importDist("governance/store.js"),
  importDist("agents/chat.js")
]);

// Older AgentNet builds export a createLocalOwnerExecution session wrapper;
// current builds expose the same capabilities through session-id functions.
async function createLocalOwnerExecution(workspace) {
  if (runtime.createLocalOwnerExecution) {
    return runtime.createLocalOwnerExecution(workspace);
  }
  const { sessionId, deployedGraph } = await runtime.deployAgentsFromGovernance(workspace);
  return {
    deployedGraph,
    routeQuestionFromRoot: (message) => runtime.routeQuestionFromRoot(sessionId, message),
    dispose: async () => {}
  };
}

// BuildProposalSchema caps `request` at 4,096 characters, so longer task
// prompts must be truncated for the internal build path (a product
// constraint the benchmark reports; the A-conditions see the full prompt).
const INTERNAL_REQUEST_MAX_CHARS = 4_000;

async function readRequest() {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  return JSON.parse(input);
}

function normalizeRoute(route) {
  const confidence = route.selectedExperts?.length
    ? Math.max(...route.selectedExperts.map((entry) => entry.confidence))
    : null;
  return {
    zoneId: route.coordinatorZoneId,
    hops: route.hops.length,
    confidence,
    stopReason: route.stopReason,
    raw: route
  };
}

async function handle(request) {
  const { operation, payload } = request;
  switch (operation) {
    case "buildProject": {
      const result = await buildAgentNetProject(payload.workspace, {
        renderHtml: false,
        kontext: { enabled: false }
      });
      return {
        graphNodes: result.graph.nodes.length,
        graphEdges: result.graph.edges.length,
        zones: result.governance?.agents.length ?? 0,
        artifactPaths: result.artifactPaths,
        governancePaths: result.governancePaths
      };
    }
    case "routeAndPack": {
      const execution = await createLocalOwnerExecution(payload.workspace);
      try {
        const route = await execution.routeQuestionFromRoot(payload.promptText);
        const normalized = normalizeRoute(route);
        const target = execution.deployedGraph.agents.find(
          (agent) => agent.id === normalized.zoneId
        );
        const pack = await assembleLocalContextForZone(
          payload.workspace,
          normalized.zoneId,
          payload.promptText
        );
        return {
          route: normalized,
          zoneFilePaths: target?.filePaths ?? [],
          pack
        };
      } finally {
        await execution.dispose();
      }
    }
    case "internalBuild": {
      const execution = await createLocalOwnerExecution(payload.workspace);
      try {
        return await internalBuild(execution, payload);
      } finally {
        await execution.dispose();
      }
    }
    default:
      throw new Error(`Unknown adapter operation: ${String(operation)}`);
  }
}

// Both internal conditions run through the product's own planBuildProposal
// entry point (file selection, budgets, proposal finalization, transactional
// apply), differing only in what the dispatched owner sees:
//   B0 — a generic root owner whose knowledge holds only the selected files:
//        no zone structure, no children, no accumulated snippets.
//   B1 — the real deployed zone graph, routed by owner descent.
async function internalBuild(execution, payload) {
  // plan-build-proposal.js is absent from some AgentNet builds, so it is
  // loaded only when the internal conditions actually run.
  const { planBuildProposal } = await importDist("application/plan-build-proposal.js");
  const root = execution.deployedGraph.agents.find((agent) => agent.kind === "root");
  if (!root) throw new Error("Deployed graph has no ROOT zone.");

  const request = payload.promptText.slice(0, INTERNAL_REQUEST_MAX_CHARS);
  let route = null;
  let selectedPaths = [];
  let routeUnscoped;
  let dispatchBuild;
  if (payload.condition === "B0") {
    routeUnscoped = async () => ({
      coordinatorZoneId: root.id,
      hops: [],
      selectedChildren: [],
      selectedExperts: [],
      stopReason: "b0-generic-baseline"
    });
    dispatchBuild = async (baseDir, zoneId, message, files) => {
      selectedPaths = files.map((file) => file.path);
      const genericRoot = {
        ...root,
        childAgentIds: [],
        filePaths: selectedPaths,
        knowledge: {
          ...root.knowledge,
          childAgentIds: [],
          filePaths: selectedPaths,
          snippets: []
        }
      };
      const engine = new AgentKnowledgeChatEngine(
        [genericRoot],
        execution.chatEngine.provider
      );
      return engine.build(zoneId, message, files);
    };
  } else if (payload.condition === "B1") {
    routeUnscoped = async (baseDir, question) => {
      const descent = await execution.routeQuestionFromRoot(question);
      route = normalizeRoute(descent);
      return descent;
    };
    dispatchBuild = (baseDir, zoneId, message, files) => {
      selectedPaths = files.map((file) => file.path);
      return execution.chatEngine.build(zoneId, message, files);
    };
  } else {
    throw new Error(`Unsupported internal condition: ${String(payload.condition)}`);
  }

  const result = await planBuildProposal(
    payload.workspace,
    { request, application: { autoApply: true, trusted: true } },
    // A dependencies argument replaces the defaults wholesale, and only
    // readGeneration/applyProposal have internal fallbacks.
    { loadOwnershipIndex, routeUnscoped, dispatchBuild }
  );
  const proposal = result.proposal;
  const zoneId = proposal.targetZoneId;
  const target = execution.deployedGraph.agents.find((agent) => agent.id === zoneId);
  return {
    route: route ?? { zoneId, hops: 0, confidence: null, stopReason: "b0-generic-baseline" },
    zoneId,
    zoneFilePaths: payload.condition === "B0" ? selectedPaths : target?.filePaths ?? [],
    selectedPaths,
    proposal,
    proposalBytes: Buffer.byteLength(JSON.stringify(proposal)),
    filesTouched: proposal.changes.map((change) => change.path),
    // applyBuildProposal is transactional: it throws on failure, so a
    // returned result means every change landed.
    applied: [],
    application: result.application
  };
}

try {
  const request = await readRequest();
  const value = await handle(request);
  const provider = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY
    ? "claude"
    : "deterministic";
  if (value && typeof value === "object" && !Array.isArray(value)) {
    value.provider = provider;
  }
  process.stdout.write(`${JSON.stringify({ ok: true, value })}\n`);
} catch (error) {
  process.stdout.write(`${JSON.stringify({
    ok: false,
    error: error instanceof Error ? error.stack ?? error.message : String(error)
  })}\n`);
  process.exitCode = 1;
}
