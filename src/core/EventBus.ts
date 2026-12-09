import { EventEmitter } from "node:events";
import type { CognitiveEvent } from "./types.js";

export class EventBus {
  private emitter = new EventEmitter();

  publish<T>(event: CognitiveEvent<T>): void {
    this.emitter.emit(event.type, event);
  }

  subscribe<T>(
    eventType: string,
    handler: (event: CognitiveEvent<T>) => void
  ): void {
    this.emitter.on(eventType, handler);
  }

  unsubscribe(
    eventType: string,
    handler: (...args: any[]) => void
  ): void {
    this.emitter.off(eventType, handler);
  }
}