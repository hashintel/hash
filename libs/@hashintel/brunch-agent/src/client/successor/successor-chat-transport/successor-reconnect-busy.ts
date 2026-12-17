/**
 * A reconnect the durable agents server still had no room for (429) once
 * every attempt was spent. The turn may well be running; nothing was
 * followed.
 */
export class SuccessorReconnectBusy extends Error {
  public constructor() {
    super("The server has no room to follow this conversation's turn yet.");
    this.name = "SuccessorReconnectBusy";
  }
}
