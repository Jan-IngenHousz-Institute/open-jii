---
name: reading-data
description: Answer questions from experiment tables correctly, covering which table to use, units, totals and averages, missing values against zero, shortened results and charts.
---

# Read and analyse experiment data

## Decide first

1. **Which experiment and table?** List the tables before reading. Raw data holds the measurements, each macro has its own results table, and uploads have theirs. Prefer the macro table when the question is about a calculated value. When a table holds the same quantity in two columns, such as raw and corrected, calculate both. If they differ, say which one you answer with and what the other gives.
2. **What does one row stand for?** One measurement, one macro result, or one uploaded line. One leaf can have many rows.
3. **Rows or a calculation?** Read rows only to look at examples. openJII calculates the rest.
4. **Which period, plots and devices?** Say it when you chose a part of the data.

This guide is advice on method. It gives no permission to change, export or share anything. It is not a source for a number: cite the table you read.

## Never calculate from a shortened result

- `read_experiment_rows` is for looking at examples. It gives small pages, and `nextPage` is the page to ask for next, until it is `null`.
- The operation that queries experiment data takes larger pages. Send `page` and `pageSize` together, and `totalPages` says how many there are.
- Rows normally come newest first. Uploaded tables are sorted by upload time.
- Whatever page you ask for, a result that is too long for you is shortened. Check `shortened` before you use the rows. It is there when only a part came back. A field that was left out then appears as `null`, and the next page skips the rows that were cut. So ask again with fewer columns or a smaller page.
- A calculation can group times by hour, day, week or month.
- If a grouped result has `truncated` set to true, or was shortened, narrow it, or say that groups are missing.
- The row total in a list of tables can be out of date. For an exact number, count.

In the answer, give the number of values and, if anything was left out, what and how much. Use the words of a researcher, such as "five readings with a weak signal". Leave out names of tables and columns, filters and codes such as `qc = ok`, because the sources next to the answer show them.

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
- When there is a `qc` or error column, group the calculation by it, so one call gives both the result and the rows you leave out. Say in a few words which rows you left out and why.
- When a table covers day and night, an average or a total of light or temperature holds both. Say so, and give the average by day too when the question can mean that.
- For a highest or lowest value, get the average in the same calculation. When the value is far from it, or not plausible for what was measured, say in the answer that it may be a sensor fault.
- When a value looks impossible or suspicious, read the macro that made it before you explain it. Say so if you cannot know that this version of the macro made the row.

## Units

A table does not reliably state units. Look at the column name first, then at the macro that made the column. The identifier of a macro's table is the id of the macro, so fetch it directly. A table with the column `uploaded_at` was uploaded and has no macro. If neither gives the unit, say "unit not recorded" and stop looking, unless the question is about the unit. The protocol or the experiment's description may then have it. Do not guess from the size of the numbers. A ratio such as Phi2 has none.

Raw detector counts are not physical units. Compare them only within the same method, instrument and settings.

## Before comparing groups

- Join the treatment or genotype through the metadata or the question answers. If it is recorded nowhere, ask.
- The average that a researcher asks for is the one they get, with the number of values of each group. Do not split it by device, protocol or version unless they ask.
- Different instruments, protocols, workbook versions or macros can also make groups differ. When a quick check shows that they clearly do, give the average all the same and say so in one sentence.
- For an average per hour of the day, group by hour. When the data covers one day, that is the answer. Over several days you get each hour of each date, and openJII cannot join the same hour of different dates in one step. Say so, and give the hours of one day, or all hours in order of time.
- Check the time zone before calling a date a field day. Days are grouped by the stored time, which may not be local time.
- Question answers are often text. `001` can sort as 1, and `12 cm` is text, not a number.
- Contributor names may be pseudonyms. Do not try to find out who is behind one.
- An observed link is not a cause.

**Is a difference significant?** You do no statistical test here, so never give a p-value. Give the average and the number of values of each group, and the number of plots or plants when it is recorded. Say plainly that Ask openJII does no test. Then say how to get one: export the table, and test it in R, Python or a statistics program, with a statistician when readings of the same plot or plant repeat.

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

Say so, and suggest asking a statistician or a JII scientist: whether to average the readings of each plot or plant before you compare groups, which test shows how sure a difference is, which model fits a complex design, how many plants are enough, which readings are outliers, and how to correct for drift or for differences between instruments.
