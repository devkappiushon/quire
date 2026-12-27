import "@/styles/globals.css";
import "@fontsource-variable/inter";
import { DirectionProvider } from "@/components/foundations/direction/direction";
import { ComposerLoader } from "@/components/application/composer-loader/composer-loader";

export default function ComposerLoaderDemo() {
  return (
    <DirectionProvider locale="en-US">
      <div style={{ width: 400, fontFamily: "'Inter Variable', sans-serif" }}>
        <ComposerLoader>
          <div className="flex h-[52px] items-center px-5 text-body-regular text-text-placeholder">
            Ask the agent anything
          </div>
        </ComposerLoader>
      </div>
    </DirectionProvider>
  );
}
