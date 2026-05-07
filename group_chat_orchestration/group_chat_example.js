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

// ─── 3. Build the DYNAMIC group chat workflow ────────────────────────────────
class DynamicGroupChatBuilder {
  #participants = [];
  #maxRounds = 6;
  #managerClient;

  constructor(managerClient) {
    this.#managerClient = managerClient;
  }

  participants(...agents) {
    this.#participants.push(...agents);
    return this;
  }

  build() {
    const agents = this.#participants;
    const maxRounds = this.#maxRounds;
    const managerClient = this.#managerClient;

    return {
      async *run(task) {
        let conversation = [{ role: "user", content: task }];
        console.log(`\n[MANAGER]: Starting dynamic discussion for: "${task}"`);

        for (let round = 0; round < maxRounds; round++) {
          // ─── THE DYNAMIC CHOICE ───
          // Instead of a loop, the manager ANALYZES the chat to pick the next speaker
          const selectionResponse = await managerClient.chat.completions.create({
            model: process.env.AZURE_OPENAI_DEPLOYMENT,
            messages: [
              { 
                role: "system", 
                content: `You are the Group Chat Manager. 
                Based on the conversation so far, who should speak next to best address the user's task?
                Available agents: ${agents.map(a => a.name).join(", ")}.
                If the task is fully resolved, respond with 'FINISH'.
                Otherwise, respond ONLY with the name of the agent.` 
              },
              ...conversation,
            ],
          });

          const choice = selectionResponse.choices[0].message.content.trim();

          if (choice.includes("FINISH")) {
            console.log(`\n[MANAGER]: Decision reached. Terminating conversation.`);
            break;
          }

          const agent = agents.find(a => a.name.toLowerCase() === choice.toLowerCase()) || agents[0];
          console.log(`\n[MANAGER]: Round ${round + 1} - Selected agent: ${agent.name}`);

          const response = await agent.client.chat.completions.create({
            model: process.env.AZURE_OPENAI_DEPLOYMENT,
            messages: [
              { role: "system", content: agent.instructions },
              ...conversation,
            ],
          });

          const content = response.choices[0].message.content;
          const message = { role: "assistant", name: agent.name, content };
          conversation.push(message);

          yield { type: "agent_response", data: message };
        }

        yield { type: "output", data: conversation };
      },
    };
  }
}

// ─── 4. Run the Dynamic Example ──────────────────────────────────────────────
async function main() {
  const client = createChatClient();

  const researcher = createAgent(
    client,
    "Researcher",
    "Provide factual data and constraints for the topic. Keep it concise."
  );

  const creative = createAgent(
    client,
    "Creative",
    "Suggest bold, innovative ideas. Don't worry about constraints yet."
  );

  const critic = createAgent(
    client,
    "Critic",
    "Identify flaws or risks in the proposed ideas. Be professional but firm."
  );

  // We pass the client to the builder so it can act as the 'Manager'
  const workflow = new DynamicGroupChatBuilder(client)
    .participants(researcher, creative, critic)
    .build();

  const task = "Plan a viral marketing stunt for a new zero-gravity coffee cup.";
  let outputs = [];

  for await (const event of workflow.run(task)) {
    if (event.type === "agent_response") {
      const msg = event.data;
      console.log(`[${msg.name.toUpperCase()}]: ${msg.content.substring(0, 150)}...`);
    }
    if (event.type === "output") {
      outputs = event.data;
    }
  }

  console.log("\n" + "=".repeat(60));
  console.log(`DISCUSSION COMPLETE. Total turns: ${outputs.length - 1}`);
}

main().catch(console.error);
