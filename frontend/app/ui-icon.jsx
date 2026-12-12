import {
  Activity, ArrowRight, CircleAlert, Code2, Columns2, Crosshair, FileText, FolderOpen,
  Globe, Info, Layers3, Play, RotateCw, ScanLine, Upload, X,
} from "lucide-react";

const icons = {
  globe: Globe, scan: ScanLine, upload: Upload, file: FileText, folder: FolderOpen,
  play: Play, compare: Columns2, info: Info, warning: CircleAlert, refresh: RotateCw,
  crosshair: Crosshair, arrow: ArrowRight, layers: Layers3, remove: X, activity: Activity, code: Code2,
};

export default function Icon({ name, size = 18 }) {
  const Glyph = icons[name];
  return Glyph ? <Glyph size={size} strokeWidth={1.7} aria-hidden="true"/> : null;
}
