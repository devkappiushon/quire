import "@/styles/globals.css";
import "@fontsource-variable/inter";
import { DirectionProvider } from "@/components/foundations/direction/direction";
import { FREE_COMPONENT_PREVIEWS } from "@/components/application/docs/component-previews-free";

const Preview = FREE_COMPONENT_PREVIEWS["/components/notification-center"]!;

export default function NotificationCenterDemo() {
  return (
    <DirectionProvider locale="en-US">
      <div
        className="group/card relative overflow-hidden [container-type:inline-size]"
        style={{ width: 400, height: 230, fontFamily: "'Inter Variable', sans-serif" }}
      >
        <Preview />
      </div>
    </DirectionProvider>
  );
}
