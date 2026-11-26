# FocusDetection: Dataset and Source Code

This package contains the dataset and tool implementation for **FocusDetection**, which detects screen-reader focus-structure issues in HarmonyOS applications through collaboration between platform-aware rules and a multimodal large language model (MLLM).

This README provides an overview of the package and explains how to prepare the supplied data for reproduction.

## Package Contents

| Location                                                | Contents                                                                                |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `Data_sets/`                                            | Dataset files used with the detection and experiment tools.                             |
| [Data_sets/README_EN.md](Data_sets/README.md)           | Dataset-specific documentation and usage information.                                   |
| `FocusDetection/`                                       | Detection tool implementation and supporting scripts.                                   |
| [FocusDetection/README_EN.md](FocusDetection/README.md) | Environment requirements, tool usage, input and output formats, and execution examples. |

## Reproducing the Results

1. **Read the detailed instructions.** Consult the [dataset README](Data_sets/README_EN.md) to understand the supplied data and the [tool README](FocusDetection/README_EN.md) to set up the required environment.

2. **Copy the dataset into the tool directory.** Copy the data files and subdirectories inside `Data_sets/` directly into `FocusDetection/`. Preserve their relative paths and merge directories with matching names. Each item at `Data_sets/<relative-path>` should be available at `FocusDetection/<relative-path>` after copying.

   Both directories contain a file named `README_EN.md`. **Exclude the dataset's top-level `README_EN.md` when copying**, so the tool's own README remains in place. Keep this overview README in `FocusDetection_Source/`.

3. **Use the tool directory as the working directory.** Open a terminal in `FocusDetection_Source/FocusDetection/`. Run the commands shown in the tool README from this directory, using the relative paths documented there.

4. **Run the relevant workflow.** Follow the commands in the [tool README](FocusDetection/README_EN.md) for the detection or experiment workflow you wish to reproduce using the supplied data. Configure any required source-code paths, device connections, or model API credentials as described for that workflow. Refer to the same README for output locations and result interpretation.
