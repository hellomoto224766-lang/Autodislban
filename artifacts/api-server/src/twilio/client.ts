import twilio, { type Twilio } from "twilio";
import { config } from "../lib/config";

let client: Twilio | null = null;

export function getTwilioClient(): Twilio {
  if (!client) {
    client = twilio(config.twilio.accountSid, config.twilio.authToken);
  }
  return client;
}
