import "./globals.css";

export const metadata = {
  title: "LGG Evaluation Study",
  description: "Explore native-pixel MRI segmentation outputs and cross-validation results for the LGG evaluation study.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
