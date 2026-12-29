// Nextcloud applications that are already running. Whoever started them also stops them.
import {
  finite,
  type PreparationComponent,
} from "@ux-app-patterns/execution-model";
import {
  baseAddress,
  verifyApplications,
  type Applications,
} from "./applications.ts";
import { mappingOf, refuseUnknown } from "./settings.ts";

function applicationsOf(value: unknown): Applications {
  const addresses = Object.entries(mappingOf("applications", value));
  if (!addresses.length) throw new Error("applications names no application");
  return Object.fromEntries(
    addresses.map(([name, url]) => [
      name,
      { url: baseAddress(`applications.${name}`, url) },
    ]),
  );
}

export default {
  role: "preparation",
  create({ options }) {
    refuseUnknown("option", options, ["applications"]);
    const applications = applicationsOf(options.applications);
    return finite(async ({ inputs, artifacts }) => {
      refuseUnknown("input", inputs, []);
      await verifyApplications(applications, artifacts);
      return applications;
    });
  },
} satisfies PreparationComponent<Applications>;
