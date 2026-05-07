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

// ─── 2. Define specialized agents ───────────────────────────────────────────
function createAgent(client, name, instructions) {
  return { name, instructions, client };
}

// ─── 3. Build the Magentic Workflow (Advanced Planning) ─────────────────────
class MagenticWorkflow {
  #managerClient;
  #agents = [];

  constructor(managerClient, agents) {
    this.#managerClient = managerClient;
    this.#agents = agents;
  }

  async run(task) {
    console.log(`\n[MAGENTIC] Initializing project for: "${task}"`);
    
    // The "Task Ledger" - The central source of truth for the manager
    let taskLedger = {
      mainGoal: task,
      factsGathered: [],
      currentPlan: "Analyze request and determine initial steps.",
      subtasksCompleted: [],
      isProjectFinished: false
    };

    for (let round = 1; round <= 6; round++) {
      console.log(`\n--- ROUND ${round}: MANAGER PLANNING ---`);
      
      // Step 1: The Manager reviews the Ledger and Decides the NEXT move
      const planningResponse = await this.#managerClient.chat.completions.create({
        model: process.env.AZURE_OPENAI_DEPLOYMENT,
        messages: [
          { 
            role: "system", 
            content: `You are the Magentic Manager. You coordinate a team to solve complex tasks.
            Available agents: ${this.#agents.map(a => a.name).join(", ")}.
            
            Based on the Task Ledger, you must either:
            1. Assign a specific subtask to an agent.
            2. Declare the project finished and provide the final answer.
            
            Respond in JSON: {
              "updatedPlan": "string describing the next 2-3 steps",
              "nextAgent": "AgentName or null",
              "subtaskInstructions": "string for the agent",
              "finalAnswer": "string or null if not finished"
            }`
          },
          { role: "user", content: `CURRENT TASK LEDGER: ${JSON.stringify(taskLedger, null, 2)}` }
        ],
        response_format: { type: "json_object" }
      });

      const plan = JSON.parse(planningResponse.choices[0].message.content);
      taskLedger.currentPlan = plan.updatedPlan;

      if (plan.finalAnswer) {
        console.log(`\n[MANAGER]: Goal achieved. Finalizing result.`);
        return plan.finalAnswer;
      }

      // Step 2: Delegate to the chosen agent
      const agent = this.#agents.find(a => a.name === plan.nextAgent);
      if (agent) {
        console.log(`\n[MANAGER]: Delegating to ${agent.name}...`);
        console.log(`[PLAN]: ${plan.updatedPlan}`);

        const agentResponse = await agent.client.chat.completions.create({
          model: process.env.AZURE_OPENAI_DEPLOYMENT,
          messages: [
            { role: "system", content: agent.instructions },
            { role: "user", content: plan.subtaskInstructions }
          ]
        });

        const output = agentResponse.choices[0].message.content;
        
        // Step 3: Update the Ledger with the new facts
        taskLedger.factsGathered.push({ agent: agent.name, finding: output });
        taskLedger.subtasksCompleted.push(plan.subtaskInstructions);
        
        console.log(`[${agent.name}]: Completed subtask.`);
      } else {
        console.log("[MANAGER]: No agent selected. Re-evaluating...");
      }
    }

    return "Project reached max rounds without final result.";
  }
}

// ─── 4. Assemble and Run ─────────────────────────────────────────────────────
async function main() {
  const client = createChatClient();

  const researcher = createAgent(client, "Researcher", "Gather detailed data and facts. Be precise.");
  const strategist = createAgent(client, "Strategist", "Develop recommendations and structured plans based on data.");
  const writer = createAgent(client, "Writer", "Draft professional content and executive summaries.");

  const workflow = new MagenticWorkflow(client, [researcher, strategist, writer]);

  // Complex, open-ended task
  const task = "Create a 3-step growth plan for a small organic tea shop wanting to expand to online sales.";
  
  const finalResult = await workflow.run(task);
  
  console.log("\n" + "=".repeat(60));
  console.log("FINAL MAGENTIC DELIVERABLE");
  console.log("=".repeat(60));
  console.log(finalResult);
}

main().catch(console.error);
