# FocusDetection

FocusDetection checks how screen readers move through HarmonyOS apps built with ArkUI.
It can flag controls that a screen reader skips, redundant focus stops, and related text
split across several stops. The tool maps observed focus stops to the ArkUI component
tree, applies platform-specific rules, and sends cases that need contextual judgment
to a multimodal language model for review.

## Study and citation

This repository contains the code and evaluation data for the following manuscript.

> **FocusDetection: Runtime Detection of Screen-Reader Focus-Structure Issues in HarmonyOS Apps with Rules and Multimodal Review**  
> Jian Zhao, Zhirui Chen, Mingliang Liu, Zhejun Kuang, and Huaxiao Liu. *Unpublished manuscript.*

If you use the tool, dataset, or expert annotations in your research, please cite the
manuscript above and link to the exact commit or release you used.

## Repository contents

| Directory | Contents | Documentation |
| --- | --- | --- |
| [`Data_sets/`](Data_sets/) | Evaluation data and expert annotations | [Dataset guide](Data_sets/README.md) |
| [`FocusDetection/`](FocusDetection/) | Detector, supporting scripts, and experiment workflows | [Tool guide](FocusDetection/README.md) |

## Evaluation scope

The main evaluation covered 95 page states from 15 open-source HarmonyOS apps.
Experts confirmed 193 focus issues across these page states. We used GLM-4.6V for
multimodal review and ran the detector five times on the same inputs. The separate
experiment with injected defects used a different set of test cases.

## Reproduce the evaluation

Start in the directory containing this README and both directories listed above.
Use a fresh working copy so that merging the data leaves your original files intact.

1. **Set up the environment.** Follow the [tool guide](FocusDetection/README.md) to install the dependencies. Check the [dataset guide](Data_sets/README.md) for the inputs needed by your chosen workflow.
2. **Copy the data.** Copy the contents of `Data_sets/` into `FocusDetection/`, preserving relative paths and merging directories with matching names. Skip only the top-level `Data_sets/README.md` so that `FocusDetection/README.md` stays intact. After copying, each input at `Data_sets/<relative-path>` should also be present at `FocusDetection/<relative-path>`.
3. **Run the workflow.** From the repository root, run `cd FocusDetection`. Follow the detection or experiment commands in the [tool guide](FocusDetection/README.md). Depending on the workflow, you may need to configure source code paths, a device connection, or model API credentials. Keep credentials out of version control.
4. **Check the outputs.** The [tool guide](FocusDetection/README.md) describes the output files and how to interpret them. When comparing results with the manuscript, include unresolved candidates in the main evaluation and keep the injected defects separate. The reported scores are averages across five runs, so a single run may differ.
