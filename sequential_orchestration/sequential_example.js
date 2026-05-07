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

// ─── 2. Define your agents ────────────────────────────────────────────────────
function createAgent(client, name, instructions) {
  return { name, instructions, client };
}

// ─── 3. Build the sequential workflow ────────────────────────────────────────
class SequentialBuilder {
  #participants = [];

  participants(...agents) {
    this.#participants.push(...agents);
    return this;
  }

  build() {
    const agents = this.#participants;
    return {
      // ─── 4. Run the workflow ───────────────────────────────────────────────
      async *run_stream(task) {
        console.log(`\nStarting sequential workflow with ${agents.length} agents...\n`);
        
        let conversation = [{ role: "user", content: task }];

        for (const agent of agents) {
          const response = await agent.client.chat.completions.create({
            model: process.env.AZURE_OPENAI_DEPLOYMENT,
            messages: [
              { role: "system", content: agent.instructions },
              ...conversation,
            ],
          });

          const agentOutput = response.choices[0].message.content;
          
          // Add agent's contribution to the conversation history
          conversation.push({ role: "assistant", name: agent.name, content: agentOutput });

          // Yield a WorkflowOutputEvent (as requested)
          yield { 
            type: "WorkflowOutputEvent", 
            agentName: agent.name, 
            content: agentOutput 
          };
        }

        // Final event to signal completion and provide the full history
        yield { type: "final_result", conversation };
      },
    };
  }
}

// ─── 5. Process the workflow events ──────────────────────────────────────────
async function main() {
  const client = createChatClient();

  const researcher = createAgent(
    client,
    "Researcher",
    "You are a research assistant. Provide a detailed summary of the key facts about the topic."
  );

  const writer = createAgent(
    client,
    "Writer",
    "You are a professional writer. Take the research provided and write a compelling short article."
  );

  const editor = createAgent(
    client,
    "Editor",
    "You are a meticulous editor. Review the article for clarity, tone, and grammar, and provide the final polished version."
  );

  const workflow = new SequentialBuilder().participants(researcher, writer, editor).build();

  const task = "The impact of artificial intelligence on modern healthcare.";
  let finalConversation = [];

  console.log(`Task: ${task}\n${"=".repeat(60)}`);

  for await (const event of workflow.run_stream(task)) {
    if (event.type === "WorkflowOutputEvent") {
      console.log(`\n[${event.agentName}] completed their task.`);
      console.log(`Output: ${event.content.substring(0, 100)}...`);
    }
    
    if (event.type === "final_result") {
      finalConversation = event.conversation;
    }
  }

  // ─── 6. Extract the final conversation ─────────────────────────────────────
  console.log("\n" + "=".repeat(60));
  console.log("FINAL SEQUENTIAL CONVERSATION HISTORY");
  console.log("=".repeat(60));

  finalConversation.forEach((msg) => {
    const role = msg.name || msg.role;
    console.log(`\n[${role.toUpperCase()}]:\n${msg.content}`);
    console.log("-".repeat(60));
  });
}

main().catch(console.error);
