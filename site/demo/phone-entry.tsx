import { createRoot } from "react-dom/client";
import { Experiences } from "./experiences.js";
import { Phone } from "./phone.js";

// Mount the phone in the surrounding launch page, sharing the embedded renderer’s
// offline store. A standalone workbench has no phone to mount.
const phone = window.frameElement?.ownerDocument.getElementById("iphone-app");
if (phone) createRoot(phone).render(<Phone />);

const tabs = document.getElementById("experience-tabs");
const inspector = document.getElementById("experience-inspector");
if (tabs && inspector) createRoot(tabs).render(<Experiences inspector={inspector} />);
