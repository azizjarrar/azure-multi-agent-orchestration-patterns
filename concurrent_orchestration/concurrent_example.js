import "dotenv/config";
import { AIProjectClient } from "@azure/ai-projects";
import { DefaultAzureCredential } from "@azure/identity";

// ─── 1. Create your chat client ───────────────────────────────────────────────
// AzureOpenAIChatClient equivalent — connects to your Azure AI Foundry project
// and returns an OpenAI-compatible client for the specified deployment.
// Authentication uses your Azure CLI session (run `az login` once if needed).
function createChatClient() {
  const projectClient = new AIProjectClient(
    process.env.AZURE_OPENAI_ENDPOINT,
    new DefaultAzureCredential()
  );
  return projectClient.getOpenAIClient(process.env.AZURE_OPENAI_DEPLOYMENT);
}

// ─── 2. Define your agents ────────────────────────────────────────────────────
// Each agent has a name (its role) and instructions (its expertise)
function createAgent(client, name, instructions) {
  return { name, instructions, client };
}

// ─── 3. Build the concurrent workflow ────────────────────────────────────────
// ConcurrentBuilder — collects agent participants and wires up parallel execution
class ConcurrentBuilder {
  #participants = [];

  participants(...agents) {
    this.#participants.push(...agents);
    return this;
  }

  build() {
    const agents = this.#participants;
    return {
      // ─── 4. Run the workflow ───────────────────────────────────────────────
      // Runs all agents in parallel with Promise.all and yields events
      async *run(task) {

        console.log(`\nRunning ${agents.length} agents concurrently on task:\n"${task}"\n`);

        const agentRuns = agents.map(async (agent) => {
          const response = await agent.client.chat.completions.create({
            model: process.env.AZURE_OPENAI_DEPLOYMENT,
            messages: [
              { role: "system", content: agent.instructions },
              { role: "user", content: task },
            ],
          });
          return {
            agent: agent.name,
            content: response.choices[0].message.content,
          };
        });

        // Yield each result as it resolves (event-style)
        const results = await Promise.all(agentRuns);
        for (const result of results) {
          yield { type: "agent_response", data: result };
        }

        yield { type: "output", data: results };
      },
    };
  }
}

// ─── 5. Process the results ───────────────────────────────────────────────────
// Extract outputs from events and display each agent's response by name
async function main() {
  const client = createChatClient();

  const researcher = createAgent(
    client,
    "Researcher",
    "You are a market research expert. Given a topic, provide concise factual insights, trends, and risks in bullet points."
  );

  const marketer = createAgent(
    client,
    "Marketer",
    "You are a creative marketing strategist. Given a topic, craft a short compelling value proposition and target audience message."
  );

  const legal = createAgent(
    client,
    "Legal",
    "You are a legal and compliance reviewer. Given a topic, highlight the key constraints, disclaimers, and regulatory concerns."
  );

  const workflow = new ConcurrentBuilder().participants(researcher, marketer, legal).build();

  const task = "We are launching a new budget-friendly electric bike for urban commuters.";
  let outputs = [];
  for await (const event of workflow.run(task)) {
    if (event.type === "agent_response") {
      console.log(`[${event.data.agent}] responded ✓`);
    }
    if (event.type === "output") {
      outputs = event.data;
    }
  }

  // ─── Handle the aggregated responses ─────────────────────────────────────
  console.log("\n" + "=".repeat(60));
  console.log("AGGREGATED RESULTS FROM ALL AGENTS");
  console.log("=".repeat(60));

  for (const { agent, content } of outputs) {
    console.log(`\n[${agent}]:\n${content}`);
    console.log("-".repeat(60));
  }
}

main().catch(console.error);
