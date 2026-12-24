/** An invented article in Europe PMC's format. No real paper's text belongs in this repository. */
export function inventedArticle({ finding = "Shaded leaves glowed 10" } = {}): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE article PUBLIC "-//NLM//DTD JATS (Z39.96) Journal Archiving and Interchange DTD v1.2 20190208//EN" "JATS-archivearticle1.dtd">
<article xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:mml="http://www.w3.org/1998/Math/MathML" article-type="research-article">
  <front><article-meta>
    <article-id pub-id-type="pmc">PMC1</article-id>
    <article-id pub-id-type="doi">10.5555/invented.1</article-id>
    <title-group><article-title>The <italic>Moonfern</italic> glow meter</article-title></title-group>
    <permissions><license xlink:href="https://creativecommons.org/licenses/by/4.0/"><license-p>Open access under CC&#160;BY 4.0.</license-p></license></permissions>
    <abstract><p>We invented a moonfern and measured its glow.</p></abstract>
    <abstract abstract-type="graphical"><p>Graphical abstract.</p></abstract>
  </article-meta></front>
  <body>
    <p>Moonferns are &lt;imaginary&gt; plants <xref ref-type="bibr" rid="b1">[1</xref>,<xref ref-type="bibr" rid="b2">2]</xref> [<xref ref-type="bibr" rid="b3">3</xref>, <xref ref-type="bibr" rid="b4">4</xref>], as shown before (<xref ref-type="bibr" rid="b5">Nobody et al., 2020</xref>).</p>
    <sec id="s2"><label>2.</label><title>Methods</title>
      <sec id="s2-1"><title>Glow meter</title>
        <p>We used 10<sup>5</sup> photons m<sup>&#x2212;2</sup> of CO<sub>2</sub>-free light<sup><xref ref-type="bibr" rid="b1">1</xref>,<xref ref-type="bibr" rid="b2">2</xref></sup>, following <inline-formula><mml:math><mml:mi>G</mml:mi></mml:math></inline-formula>.</p>
        <list><list-item><p>Dark for one hour.</p></list-item><list-item><p>Light for two.</p></list-item></list>
      </sec>
    </sec>
    <sec id="s3"><title>Results</title>
      <p>${finding}<sup>3</sup> units, see <xref ref-type="table" rid="t1">Table 1</xref> and Table S2.
        <table-wrap id="t1"><label>Table 1</label><caption><p>Secret caption.</p></caption><table><tbody><tr><td>77.7</td></tr></tbody></table></table-wrap></p>
      <fig id="f1"><label>Figure 1</label><caption><p>Figure caption.</p></caption></fig>
      <p>The curve in <xref ref-type="fig" rid="f1">Figure 1</xref> rises.</p>
    </sec>
  </body>
  <back><ref-list><ref id="b1"><mixed-citation>Nobody A. Reference text.</mixed-citation></ref></ref-list></back>
</article>`;
}
