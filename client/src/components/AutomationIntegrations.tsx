import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { copyToClipboard } from "@/lib/clipboard";
import { CodeIcon, CopyIcon, DownloadIcon, SmartphoneIcon } from "lucide-react";
import { toast } from "sonner";
// The files users copy are the ones the E2E suite runs (tests/e2e/reporter.spec.ts, maestro.spec.ts)
import playwrightReporterSource from "../../../integrations/playwright/qualityloom-reporter.ts?raw";
import maestroWorkflowSource from "../../../integrations/maestro/github-actions.yml?raw";

const origin = window.location.origin;

/** The reporter as users should save it: defaulting to this instance's address */
const playwrightReporterCode = playwrightReporterSource.replace(
  /^const DEFAULT_URL = .*$/m,
  `const DEFAULT_URL = "${origin}";`
);
const maestroWorkflow = maestroWorkflowSource
  .replace(/^# The E2E suite runs.*\n/m, "")
  .replace(
    /QUALITYLOOM_URL: http:\/\/localhost:3000/,
    `QUALITYLOOM_URL: ${origin}`
  );

const playwrightConfigCode = `// playwright.config.ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  reporter: [
    ['list'],
    ['./qualityloom-reporter.ts'],
  ],
});`;

const maestroFlowCode = `# .maestro/checkout.yaml
appId: com.example.shop
name: Checkout with saved card   # the test case title in QualityLoom
properties:
  testCaseId: TC-12              # optional: link to an existing case
  priority: high                 # optional: used if the case is created
---
- launchApp
- tapOn: "Checkout"`;

function CodeBlock({
  code,
  testId,
  fileName,
}: {
  code: string;
  testId: string;
  fileName?: string;
}) {
  const copy = async () => {
    try {
      await copyToClipboard(code);
      toast.success("Copied to clipboard");
    } catch {
      toast.error("Could not copy; select the text and copy it manually");
    }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([code], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName!;
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="relative">
      <div className="absolute right-2 top-2 flex gap-1">
        <Button
          variant="outline"
          size="sm"
          onClick={copy}
          data-testid={`${testId}-copy`}
        >
          <CopyIcon className="h-3.5 w-3.5 mr-1" />
          Copy
        </Button>
        {fileName && (
          <Button
            variant="outline"
            size="sm"
            onClick={download}
            data-testid={`${testId}-download`}
          >
            <DownloadIcon className="h-3.5 w-3.5 mr-1" />
            Download
          </Button>
        )}
      </div>
      <pre
        className="p-4 pt-12 bg-muted rounded-md text-xs overflow-auto max-h-[28rem]"
        data-testid={testId}
      >
        {code}
      </pre>
    </div>
  );
}

function Endpoint({ path, testId }: { path: string; testId: string }) {
  return (
    <code
      className="block p-3 bg-muted rounded-md text-sm break-all"
      data-testid={testId}
    >
      POST {origin}
      {path}
    </code>
  );
}

const MAESTRO_STATUSES: Array<[string, string]> = [
  ["SUCCESS", "Passed"],
  ["WARNING", "Passed, with the warning as a comment"],
  ["ERROR", "Failed, with the failure message"],
  ["CANCELED, STOPPED", "Not run"],
];

/** Settings > Automation: how to send Playwright and Maestro results to this project. */
export function AutomationIntegrations() {
  return (
    <>
      <Card data-testid="automation-playwright">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CodeIcon className="h-5 w-5" />
            Playwright
          </CardTitle>
          <CardDescription>
            A Playwright reporter sends every run's results here when the tests
            finish
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <h4 className="font-medium mb-2">API Endpoint</h4>
            <Endpoint
              path="/api/playwright/report"
              testId="playwright-endpoint"
            />
          </div>
          <div>
            <h4 className="font-medium mb-2">Reporter</h4>
            <CodeBlock
              code={playwrightReporterCode}
              testId="playwright-reporter-code"
              fileName="qualityloom-reporter.ts"
            />
          </div>
          <div>
            <h4 className="font-medium mb-2">Configuration</h4>
            <CodeBlock
              code={playwrightConfigCode}
              testId="playwright-config-code"
            />
          </div>
          <div className="bg-blue-50 border border-blue-200 rounded-md p-4 dark:bg-blue-950/40 dark:border-blue-900">
            <h4 className="font-medium text-blue-900 dark:text-blue-200 mb-2">
              Instructions
            </h4>
            <ol className="text-sm text-blue-800 dark:text-blue-300 space-y-1 list-decimal list-inside">
              <li>
                Create an API token above and store it as a CI secret named{" "}
                <code>QUALITYLOOM_TOKEN</code>
              </li>
              <li>
                Save the reporter as <code>qualityloom-reporter.ts</code> in
                your Playwright project and add it to{" "}
                <code>playwright.config.ts</code>
              </li>
              <li>
                Optionally set <code>QUALITYLOOM_URL</code> (if your tests reach
                QualityLoom at another address) and{" "}
                <code>QUALITYLOOM_RUN_NAME</code>
              </li>
              <li>
                Link a test to an existing case with the tag <code>@TC-12</code>
                , or <code>TC-12</code> in its title; otherwise it is matched by
                exact title, or a new automated case is created
              </li>
              <li>
                A test in <code>describe</code> blocks is titled with them, as
                Playwright prints it (<code>Login › works</code>). Tests with
                the same title at the top level of different files share one
                case: give them a <code>describe</code> block or a tag
              </li>
              <li>
                A test that runs in several projects (browsers, devices) is one
                case with a result per project, and each result notes its
                project
              </li>
              <li>
                To check the setup without recording anything, run once with{" "}
                <code>QUALITYLOOM_DRY_RUN=true</code>: the reporter prints which
                case each test would go to
              </li>
            </ol>
          </div>
        </CardContent>
      </Card>

      <Card data-testid="automation-maestro">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <SmartphoneIcon className="h-5 w-5" />
            Maestro
          </CardTitle>
          <CardDescription>
            Upload the JUnit report that{" "}
            <code>maestro test --format junit</code> writes, from CI or any
            machine
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <h4 className="font-medium mb-2">API Endpoint</h4>
            <Endpoint path="/api/maestro/report" testId="maestro-endpoint" />
            <p className="text-sm text-muted-foreground mt-2">
              Send the XML file as the request body with{" "}
              <code>Content-Type: application/xml</code>. Optional query
              parameters: <code>runName</code>, <code>description</code>,{" "}
              <code>utcOffset</code> (the runner&apos;s time zone, e.g.{" "}
              <code>$(date +%z)</code>: Maestro writes each flow&apos;s start
              time without one), and <code>dryRun=true</code> to see how flows
              would be matched without recording anything.
            </p>
          </div>
          <div>
            <h4 className="font-medium mb-2">Flow</h4>
            <CodeBlock code={maestroFlowCode} testId="maestro-flow-code" />
          </div>
          <div>
            <h4 className="font-medium mb-2">GitHub Actions</h4>
            <CodeBlock
              code={maestroWorkflow}
              testId="maestro-ci-code"
              fileName="maestro.yml"
            />
          </div>
          <div>
            <h4 className="font-medium mb-2">Results</h4>
            <table className="text-sm">
              <tbody>
                {MAESTRO_STATUSES.map(([maestro, result]) => (
                  <tr key={maestro}>
                    <td className="pr-6 py-0.5 font-mono text-xs">{maestro}</td>
                    <td className="py-0.5">{result}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="bg-blue-50 border border-blue-200 rounded-md p-4 dark:bg-blue-950/40 dark:border-blue-900">
            <h4 className="font-medium text-blue-900 dark:text-blue-200 mb-2">
              Instructions
            </h4>
            <ol className="text-sm text-blue-800 dark:text-blue-300 space-y-1 list-decimal list-inside">
              <li>
                Create an API token above and store it as a CI secret named{" "}
                <code>QUALITYLOOM_TOKEN</code>
              </li>
              <li>
                Give each flow a <code>name</code>; add a{" "}
                <code>testCaseId</code> property to link it to an existing case
                (or set <code>junitId: TC-12</code>). Otherwise flows are
                matched by <code>TC-12</code> in the name, then by exact title,
                or a new automated case is created
              </li>
              <li>
                Run <code>maestro test --format junit --output report.xml</code>
                , then upload <code>report.xml</code> even when flows failed.
                Each upload becomes one test run; with several devices, each
                result notes its device
              </li>
            </ol>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
