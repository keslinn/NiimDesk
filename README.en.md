<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong></p>

<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="src/assets/niimdesk-logo-on-dark.svg">
    <img src="src/assets/niimdesk-logo.svg" width="256" alt="NiimDesk">
  </picture>
  <br>
  Label Designer
</h1>

<p align="center">Design and preview labels in your browser. Print directly to a NIIMBOT printer over USB serial or Bluetooth.<br>Run NiimDesk on your computer or local network. No account required.</p>

<p align="center"><strong><a href="https://keslinn.github.io/NiimDesk/">Try it online&nbsp;&#x2197;&#xFE0E;</a></strong></p>

<p align="center">
  <img src="images/license.svg" alt="MIT License">
  <img src="images/preview.svg" alt="Development Preview">
  <img src="images/svelte.svg" alt="Svelte 5">
  <img src="images/typescript.svg" alt="TypeScript 5.9">
</p>

<p align="center"><a href="#features">Features</a> · <a href="#printer-compatibility">Compatibility</a> · <a href="#quick-start">Quick start</a> · <a href="#user-guide">User guide</a> · <a href="#roadmap">Roadmap</a> · <a href="#acknowledgments">Acknowledgments</a></p>

![Designing a 50 × 30 mm label for Osmanthus Oolong in NiimDesk](images/niimdesk-en.png)

## Features

| Feature | What you can do |
| --- | --- |
| **Visual editor** | Drag, resize, rotate, and align elements on a canvas sized to your label stock. |
| **Direct printing** | Connect to a NIIMBOT printer over USB serial or Bluetooth and preview the black-and-white output. |
| **Batch printing** | Import an Excel or CSV file, generate labels from each row, and set copies per row. |
| **Dynamic content** | Use spreadsheet fields, serial numbers, dates, and times in text, barcodes, and QR codes. |
| **Images and PDFs** | Import images or PDFs and fine-tune how they print in black and white. |
| **Local library** | Save layouts and import or export label files for reuse and backup. |
| **Local processing** | Work with labels and spreadsheets in your browser without an account. |
| **Self-hosting** | Run NiimDesk on your computer or local network. Edit, preview, and print without internet access. |
| **Languages** | Switch between Simplified Chinese and English. |

## Printer compatibility

NiimDesk has successfully connected to each printer below and printed labels on it.

| Printer model | Resolution | Print test |
| --- | --- | --- |
| NIIMBOT M2_H | 300 DPI | Passed |
| NIIMBOT B3S | 203 DPI | Passed |
| NIIMBOT B3S_P | 203 DPI | Passed |
| NIIMBOT B203 | 203 DPI | Passed |

Results may vary by hardware revision, firmware, and connection method. If you try another model, please share the model, connection method, operating system, and print results in GitHub Issues.

## Browser compatibility

We recommend desktop **Chrome** or **Edge**. You can design and preview labels before connecting a printer.

| Connection | Requirements |
| --- | --- |
| USB serial | The browser supports Web Serial and the operating system recognizes the printer’s serial port. |
| Bluetooth | The browser and operating system support Web Bluetooth, and Bluetooth is on. |

When prompted, select the printer in the browser’s device picker and grant access. If one connection method is unavailable, try the other.

## Quick start

[Try NiimDesk online](https://keslinn.github.io/NiimDesk/). No installation or account required. We recommend **Chrome** or **Edge** on desktop.

### Run from source

You’ll need Git, Node.js (**24.x** recommended), and npm. If you already have the source, open the project directory and start with `npm ci`.

```sh
git clone https://github.com/keslinn/NiimDesk.git
cd NiimDesk
npm ci
npm run dev
```

Open the local URL shown in your terminal. The default is [http://localhost:5180](http://localhost:5180).

### Build and deploy

```sh
npm run build
```

Serve the contents of `dist/` from a static web server. For printer access over a local network, use an **HTTPS** address trusted by the browser. For local development, you can use `localhost`.

## User guide

### Design a label

Click **New** and set the width, height, and feed direction to match your label stock. Add text, images, barcodes, or QR codes from the toolbar on the left. Drag each item into place and adjust its appearance in the panel on the right.

For consecutive numbers, use **Serial no.** To add a production date, choose **Date & time**.

Click **Save** when the layout is ready. You can reopen it from **Library** to make changes.

> **Back up your labels**
>
> Your library is stored in the current browser. Export your labels before switching computers or clearing browser data.

### Print a batch from a spreadsheet

Suppose you need packaging labels for five teas. The brand and layout stay the same, but the tea name, origin, net weight, and product code vary. Design the label once and fill in those details from a spreadsheet.

1. Open **Data source**, import an Excel (`.xlsx`) or CSV file, and select **Enable batch printing**.
2. Insert the **Tea**, **Origin**, and **Net weight** fields into their respective text boxes. Use **Code** for both the QR code and the text beneath it.
3. Add a `$times` column to set the number of copies for each row. In this example, Osmanthus Oolong and White Peony each get two labels. The other three teas get one each, for **7 labels** in total.

![Five teas in the data source, with the number of copies for each row](images/niimdesk-data-en.png)

### Check each label before printing

Click **Print** to open the preview. Use the left and right arrows to move between rows. Row 2 shows Jasmine Tea. The QR code now encodes `TEA-0102`, matching the text below it.

![Black-and-white preview of the Jasmine Tea label, with 5 rows selected and 7 labels in total](images/niimdesk-print-en.png)

You can preview labels without a printer connected. When you're ready, choose a connection method in the upper-right corner of the editor and connect your printer. Open **Print** again and check the label type, batch scope, and total number of labels before printing.

[Copies, keyboard shortcuts and backups](docs/usage.md#english)

## Privacy and data

- **Local processing** — NiimDesk processes labels, images, and spreadsheets in your browser and communicates directly with your printer. Your files stay local.
- **Saving your work** — Click **Save** before closing or refreshing the page. Edits are not autosaved. Your library is tied to the browser and site address you use.
- **Sharing files** — Before sharing an export, check whether it includes batch data or custom fonts.
- **Privacy** — NiimDesk has no ads or activity tracking. A self-hosted web server may keep access logs depending on its configuration.

## Roadmap

NiimDesk is in development preview. Our first priority is to test print quality and reliability on physical printers. We’ll then focus on local storage, template sharing, and deployment.

### Current priorities

- [ ] Test connectivity and print quality across NIIMBOT printer models
- [ ] Expand compatibility testing on Windows
- [ ] Improve print reliability, error messages, and recovery
- [ ] Refine the editor based on feedback from everyday use

### Planned features

- [ ] **Local folders** — Choose where to save labels for easier backups and transfers.
- [ ] **Label backgrounds** — Preview colored stock and use preprinted artwork as a guide for alignment.
- [ ] **Shared templates on a local network** — Share templates through a NAS or a self-hosted server and save personal copies.
- [ ] **Web 1.0** — Improve the self-hosting guide and offline experience for the first stable web release.
- [ ] **Portable Windows app** — Run NiimDesk on Windows without an installer.

> Plans may change based on feedback and testing. Each release will document the features it includes.

## Feedback and contact

For sensitive reports, follow the [security policy](SECURITY.md).

- **Bug reports** · [Report an issue](https://github.com/keslinn/NiimDesk/issues)
- **Feature requests** · [Share an idea](https://github.com/keslinn/NiimDesk/issues)
- **Email** · [keslinnn@icloud.com](mailto:keslinnn@icloud.com)
- **Maintainer** · [Keslinn](https://github.com/keslinn)

When reporting a printing issue, please include your printer model, operating system and browser versions, connection method (USB or Bluetooth), steps to reproduce the issue, and the actual print result.

## Acknowledgments

NiimDesk is an independent project based on LabelDesk. We thank the contributors to these open-source projects.

| Project | Role in NiimDesk |
| --- | --- |
| [LabelDesk](https://github.com/Keralots/LabelDesk) | Base label editor |
| [NiimBlue](https://github.com/MultiMote/niimblue) | Label elements, canvas tools, and image processing |
| [NiimBlueLib](https://github.com/MultiMote/niimbluelib) | Communication with NIIMBOT printers |
| [Fabric.js](https://github.com/fabricjs/fabric.js) | Interactive canvas |
| [Svelte](https://github.com/sveltejs/svelte) | User interface |
| [Vite](https://github.com/vitejs/vite) | Development server and production builds |

## License

NiimDesk is available under the **MIT License**. You can use it free of charge for personal projects or internal business deployments. You can also modify it, integrate it into other products, or redistribute it. You may sell modified versions without publishing your source code.

### Use and redistribution

- **Keep the notices** — Include the copyright and MIT permission notices in all copies or substantial portions of the software. The simplest way is to ship the complete `LICENSE` file with your copy.
- **Respect third-party licenses** — Follow the licenses for any third-party code, fonts, and icons you use or distribute. Retain the notices they require. See [Third-party notices](THIRD_PARTY_NOTICES.md).
- **Credit the project (optional)** — A note such as “Based on [NiimDesk](https://github.com/keslinn/NiimDesk)” helps users find the original project.

### Name and logo guidelines

You may use the NiimDesk name and original logo when describing the project, writing tutorials, or showing screenshots of the original app. Internal deployments may keep the original branding.

When distributing a modified version, clearly identify it as a modification and name its maintainer. We recommend using your own name and logo. Without permission, do not use the NiimDesk name or logo to imply that the NiimDesk team publishes, endorses, or supports your version.

### Copyright and disclaimer

```text
Copyright (c) 2026 Rafal Stolarek
Copyright (c) 2026 Keslinn (NiimDesk contributions)
```

Keslinn’s notice covers only the new contributions in which Keslinn holds copyright. NiimDesk is an independent project unaffiliated with NIIMBOT. The software is provided as is, without warranty. Before printing a batch, print one sample to check the content, dimensions, and barcode readability.

<details>
<summary>Read the full MIT License</summary>

```text
MIT License

Copyright (c) 2026 Rafal Stolarek
Copyright (c) 2026 Keslinn (NiimDesk contributions)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

</details>
