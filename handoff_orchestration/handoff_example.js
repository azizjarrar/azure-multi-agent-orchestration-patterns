import "dotenv/config";
import { AIProjectClient } from "@azure/ai-projects";
import { DefaultAzureCredential } from "@azure/identity";

// ─── 1. Create your chat client ───────────────────────────────────────────────
function createChatClient() {
  const projectClient = new AIProjectClient(
    process.env.AZURE_OPENAI_ENDPOINT,
    new DefaultAzureCredential()
  );
  return projectClient.getOpenAIClient(process.env.AZURE_OPENAI_DEPLOYMENT);
}

// ─── 2. Define specialized agents with "Transfer" capability ────────────────
function createAgent(client, name, instructions) {
  return { name, instructions, client };
}

// ─── 3. Build the Autonomous Handoff Workflow ───────────────────────────────
class AutonomousHandoffWorkflow {
  #agents = {};

  addAgent(agent) {
    this.#agents[agent.name.toLowerCase()] = agent;
    return this;
  }

  async run(initialTask, startAgentName) {
    let currentAgent = this.#agents[startAgentName.toLowerCase()];
    let conversation = [{ role: "user", content: initialTask }];
    let isActive = true;

    console.log(`\n[SYSTEM]: Starting task with ${currentAgent.name}...`);

    while (isActive) {
      console.log(`\n[${currentAgent.name.toUpperCase()}] is processing...`);

      const response = await currentAgent.client.chat.completions.create({
        model: process.env.AZURE_OPENAI_DEPLOYMENT,
        messages: [
          { 
            role: "system", 
            content: `${currentAgent.instructions} 
            IMPORTANT: If the user's request is outside your expertise, you MUST hand off.
            To hand off, respond ONLY with: 'TRANSFER TO [AgentName]'.
            Available agents: ${Object.values(this.#agents).map(a => a.name).join(", ")}.` 
          },
          ...conversation
        ],
      });

      const reply = response.choices[0].message.content.trim();

      // Check if the agent wants to HAND OFF
      if (reply.startsWith("TRANSFER TO")) {
        const nextAgentName = reply.replace("TRANSFER TO", "").trim().toLowerCase();
        const nextAgent = this.#agents[nextAgentName];

        if (nextAgent && nextAgent !== currentAgent) {
          console.log(`\n[HANDOFF]: ${currentAgent.name} is transferring control to ${nextAgent.name}.`);
          currentAgent = nextAgent;
          // We don't add the 'TRANSFER' message to the conversation to keep it clean for the next agent
          continue; 
        }
      }

      // If no transfer, the current agent provides the final answer
      console.log(`\n[${currentAgent.name.toUpperCase()}]: ${reply}`);
      conversation.push({ role: "assistant", name: currentAgent.name, content: reply });
      isActive = false; // Task handled
    }

    return conversation;
  }
}

// ─── 4. Assemble and Run ─────────────────────────────────────────────────────
async function main() {
  const client = createChatClient();

  // The 'Triage' agent is the entry point
  const triageAgent = createAgent(
    client, 
    "Triage", 
    "You are a general intake assistant. Briefly acknowledge the request and determine if it needs a specialist."
  );

  const techAgent = createAgent(
    client, 
    "TechExpert", 
    "You handle all technical and hardware issues. Provide detailed troubleshooting steps."
  );

  const billingAgent = createAgent(
    client, 
    "BillingExpert", 
    "You handle payments, refunds, and subscription questions."
  );

  const workflow = new AutonomousHandoffWorkflow()
    .addAgent(triageAgent)
    .addAgent(techAgent)
    .addAgent(billingAgent);

  // Test Case: User asks a technical question to the Triage agent
  const task = "My Wi-Fi keeps disconnecting every 10 minutes on my Windows laptop.";
  
  await workflow.run(task, "Triage");

  console.log("\n" + "=".repeat(60));
  console.log("WORKFLOW COMPLETE");
}

main().catch(console.error);
