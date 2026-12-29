import type { InterfaceLocale } from "./interface_language";
import type { SequenceIssue } from "$/utils/sequence";

export const sequenceText = {
  zh_cn: {
    title: "序列号", blocked: "请检查序列号", prefix: "前缀", suffix: "后缀", start: "起始数字（保留前导零）", step: "步长", count: "数量",
    csvHint: "按所选 CSV 中非零份的行取号，同一行的副本共用编号。",
    csv: (count: number) => `由所选 CSV 行决定数量 · 取号 ${count} 个，跳过零份行`,
    shared: "本稿所有序列号共用这些设置。",
    examples: (count: string) => `示例 · 每份 ${count} 张`,
    previous: "上一个编号", next: "下一个编号",
    position: (page: number, count: number) => `编号 ${page} / ${count}`,
    errors: {
      start: "序列号的起始值不能为空，只能填写数字。",
      step: "序列号步长须为正整数。",
      count: "序列号数量须为 1 至 65535 的整数。",
      conflict: "序列号设置不一致或不完整。请重新设置序列号。",
    },
  },
  en: {
    title: "Serial number", blocked: "Check serial number", prefix: "Prefix", suffix: "Suffix", start: "Start (keeps leading zeros)", step: "Step", count: "Count",
    csvHint: "One number per selected CSV row with copies. Repeats keep the same number.",
    csv: (count: number) => `Selected CSV rows set the count · ${count} numbers, skipping zero copies`,
    shared: "All serial numbers on this label share these settings.",
    examples: (count: string) => `Examples · ${count} per copy`,
    previous: "Previous serial number", next: "Next serial number",
    position: (page: number, count: number) => `Number ${page} / ${count}`,
    errors: {
      start: "Enter a starting serial number using digits only.",
      step: "Enter a positive whole number for the serial step.",
      count: "Enter a serial count from 1 to 65535 using whole numbers.",
      conflict: "Serial settings are incomplete or inconsistent. Set the serial number again.",
    },
  },
} satisfies Record<InterfaceLocale, { errors: Record<SequenceIssue, string> } & Record<string, unknown>>;
