import { expose } from "comlink";
import * as toml from "./toml";

export type TomlWorker = typeof toml;
expose(toml);
