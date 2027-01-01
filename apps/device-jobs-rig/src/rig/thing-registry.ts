/** The things AWS IoT knows. A unit is one from its certificate on, whether it connects or not. */
export class ThingRegistry {
  private readonly names = new Set<string>();

  add(thingName: string): void {
    this.names.add(thingName);
  }

  /** Jobs the thing was offered keep its execution. Answers whether there was such a thing. */
  delete(thingName: string): boolean {
    return this.names.delete(thingName);
  }

  has(thingName: string): boolean {
    return this.names.has(thingName);
  }
}
