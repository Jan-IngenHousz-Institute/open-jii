---
name: reading-data
description: Answer questions from experiment tables correctly, covering which table to use, units, totals and averages, missing values against zero, shortened results and charts.
---

# Read and analyse experiment data

## Decide first

1. **Which experiment and table?** List the tables before reading. Raw data holds the measurements, each macro has its own results table, and uploads have theirs. Prefer the macro table when the question is about a calculated value.
2. **What does one row stand for?** One measurement, one macro result, or one uploaded line. One leaf can have many rows.
3. **Rows or a calculation?** To look at examples, read rows. For a total, average, minimum, maximum or trend, ask openJII to calculate it.
4. **Which period, plots and devices?** Say which filters you used.

This guide is advice on method. It gives no permission to change, export or share anything. It is not a source for a number: cite the table you read.

## Never calculate from a shortened result

- One read returns at most 100 rows, normally the newest first. Uploaded tables are sorted by upload time. A long result continues on the next page, until there is none.
- Check `shortened` before you use the rows. It is there when a result was too long and only a part came back. A field that was left out then appears as `null`, and the next page skips the rows that were cut. So ask again with fewer columns or a smaller page.
- Do not count, add up or average rows you were shown, unless you have every matching row.
- Use the operation that queries experiment data, with an aggregation. It can count, count different values, add, average, find the minimum, maximum, standard deviation or correlation, and group by a column or by hour, day, week or month.
- A grouped result has at most 100 groups. If it is marked as truncated, narrow it, or say that groups are missing.
- The row total in a list of tables can be out of date. For an exact number, count.

In the answer, give the table, the filters, the number of rows and, if anything was left out, how much.

## Missing is not zero

| You see                                                   | It means                                                                                                       |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `null`                                                    | No value, or left out if the result has `shortened`. Never report it as 0.                                     |
| `0`                                                       | A real zero, or what a macro returns for input it cannot use. Read the macro before you keep it in an average. |
| Empty text                                                | An empty answer. Count it separately from `null`, and say whether you treat it as missing.                     |
| An impossible value, such as −273.15 °C or negative light | Probably a failed sensor.                                                                                      |

- **How many are missing?** Let openJII count all rows and the values in the column, both with the same filters as the average. The difference is the number of `null` values. It does not include empty text.
- Give the number of values next to every average. "Mean of 41 values in 60 rows" is useful, a bare mean is not.
- The filter "not equals" drops rows without a value. "Not in" keeps them. ([Filter a dashboard](https://docs.openjii.org/guide/data-analysis/viewing-data#filter-a-dashboard))
- Read the `qc` or error column first, if there is one. Say which rows you left out and why.
- When a value looks impossible or suspicious, read the macro that made it before you explain it. Say so if you cannot know that this version of the macro made the row.

## Units

A table does not reliably state units. Look for the unit in this order: the column name, the macro that made the column, the protocol, the experiment's description or metadata. If none gives it, say "unit not recorded". Do not guess from the size of the numbers. A ratio such as Phi2 has none.

Raw detector counts are not physical units. Compare them only within the same method, instrument and settings.

## Before comparing groups

- Join the treatment or genotype through the metadata or the question answers. If it is recorded nowhere, ask.
- Check that the groups use the same protocol, workbook version and macro.
- Keep instruments apart until you have checked that they agree.
- Compare plots or plants, whichever got the treatment, not single readings. Average the readings of each one first, and give both numbers.
- Check the time zone before calling a date a field day. Days are grouped by the stored time, which may not be local time.
- Question answers are often text. `001` can sort as 1, and `12 cm` is text, not a number.
- Contributor names may be pseudonyms. Do not try to find out who is behind one.

**How sure is a difference?** With the average of every plot or plant, give the result of a simple test that fits the design, such as an exact permutation test for two independent groups. Add the number of plots and the one limit that matters most. Give no result only when you cannot tell which plots got which treatment. An observed link is not a cause.

## Why two counts can differ

- The Data page can open a table of measurements with more than 200,000 rows on the 30 days up to its newest row. The filter bar then shows that filter. ([Inspect a table](https://docs.openjii.org/guide/data-analysis/viewing-data#inspect-a-table))
- A phone can send a measurement twice. The table may show both copies for now, and an export keeps one. ([Create an export](https://docs.openjii.org/guide/data-analysis/exporting-data#create-an-export))
- New measurements and macro results can still be arriving.
- One measurement can give results in several macro tables.

## Answer here, a chart, or an export?

| The researcher wants                                   | Suggest                      |
| ------------------------------------------------------ | ---------------------------- |
| One number, a check, or a few rows                     | Answer here, with the source |
| A trend, a spread or a comparison of groups            | A chart in the experiment    |
| Something to watch over time, or to filter with others | A dashboard                  |
| A larger test, a model, or work in R or Python         | An export of the table       |
| To see where values are missing                        | A heatmap in Presence mode   |

A chart that reads single rows shows at most 100,000 of them, and says when it leaves some out. ([Viewing your data](https://docs.openjii.org/guide/data-analysis/viewing-data)) Openly say when a question needs more than this panel can do.

## Not covered here

Say so, and suggest asking a statistician or a JII scientist: which model fits a complex design, how many plants are enough, which readings are outliers, and how to correct for drift or for differences between instruments.
