import "../../styles/public-chrome.css";

/** The barley at the foot of a page, in three depths. Its colors and height come from the CSS. */
export function Barley() {
  return (
    <div aria-hidden="true" className="public-barley">
      <span />
      <span />
      <span />
    </div>
  );
}
