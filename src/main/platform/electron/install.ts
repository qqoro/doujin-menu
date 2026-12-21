import { installPlatform } from "../index.js";
import { createElectronPlatform } from "./electronPlatform.js";

installPlatform(createElectronPlatform());
