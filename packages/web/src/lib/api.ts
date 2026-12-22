import {hostedPage} from "./hosted-scope";
import {hostedTransport} from "./hosted-transport";
import { LocalControlClient } from "@minu/channels-control/client";
import { ConversationClient } from "@minu/channels-core/client";

const endpoint = (import.meta.env.VITE_CHANNELS_API_URL ?? "").replace(/\/$/, "");
const controlEndpoint = (import.meta.env.VITE_CHANNELS_CONTROL_API_URL ?? "").replace(/\/$/, "");

export const conversations = new ConversationClient(hostedPage()?"/api/crew":endpoint, hostedPage()?{transport:hostedTransport(hostedPage()!,"core")}:undefined);
export const localControl = new LocalControlClient(controlEndpoint,hostedPage()?{transport:hostedTransport(hostedPage()!,"control")}:undefined);
