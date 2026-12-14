import { AgentFunction, AiModule, AiService } from "@nestjs/ai";
import { FakeModel } from "@nestjs/ai/testing";
import { Controller, Injectable, Module, Post, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";

@Injectable()
class PaperLibrary {
  @AgentFunction({ name: "list_papers" })
  papers() {
    return ["Leaf area"];
  }
}

@Controller("assistant-spike")
class AssistantController {
  constructor(private readonly ai: AiService) {}

  @Post("read")
  async read(@Req() request: Request) {
    const result = await this.ai.generateText({
      model: new FakeModel([
        { toolCalls: [{ name: "who_am_i" }, { name: "list_experiments" }] },
        "Done",
      ]),
      tools: ["who_am_i", "list_experiments"],
      caller: { request },
      prompt: "Who am I and which experiments can I see?",
      maxSteps: 2,
    });
    return result.toolResults;
  }

  @Post("stream")
  stream(@Req() request: Request, @Res() response: Response) {
    return this.ai
      .streamText({
        model: new FakeModel([{ toolCalls: [{ name: "list_papers" }] }, "Leaf area"]),
        prompt: "What is in my library?",
        caller: { request },
        tools: ["list_papers"],
        maxSteps: 2,
      })
      .pipeUIMessageStreamToResponse(response);
  }
}

@Module({
  imports: [AiModule.forRoot({ models: { default: new FakeModel() } })],
  providers: [PaperLibrary],
  controllers: [AssistantController],
})
export class AssistantModule {}
