import Image from "next/image";
import { Fragment } from "react";

import { HOME_LOOK, type HomePhoneShot } from "../_components/home-shots";
import { NativeScreen, type ScreenId } from "../_components/native-screen";

type Tile = HomePhoneShot | Extract<ScreenId, `${string}-phone`>;

const COLUMNS: Tile[][] = [
  ["statement", "kyc", "expenses", "staff"],
  ["dues", "resident-phone", "sign", "collect"],
  ["collect", "expenses", "checkout", "start"],
  ["admin-phone", "paid", "statement", "find"],
  ["find", "dues", "resident-phone", "checkout"],
];

const isPortal = (tile: Tile): tile is Extract<ScreenId, `${string}-phone`> => tile.endsWith("-phone");

function Screen({ tile }: { tile: Tile }) {
  return (
    <div className="overflow-hidden rounded-[30px] bg-white shadow-[-16px_34px_50px_-18px_rgb(0_0_0/0.3)] ring-1 ring-black/10">
      {isPortal(tile) ? (
        <NativeScreen alt="" eager id={tile} look={HOME_LOOK} sizes="245px" />
      ) : (
        <Image alt="" className="h-auto w-full" height={1404} loading="eager" sizes="245px" src={`/home/phone-${tile}.webp`} width={720} />
      )}
    </div>
  );
}

/**
 * Our real screens lying at a slant and gliding past, each column its own way. Only CSS moves
 * it (`.auth-wall` in `globals.css`): no script, no canvas, and nothing follows the mouse.
 */
export function AuthWall() {
  return (
    <div className="auth-wall">
      <div className="auth-wall-plane">
        {COLUMNS.map((tiles, index) => (
          <div className="auth-wall-column" key={index}>
            {/* Twice over, so the end of one round is the start of the next. */}
            {[0, 1].map((round) => (
              <Fragment key={round}>
                {tiles.map((tile) => (
                  <Screen key={tile} tile={tile} />
                ))}
              </Fragment>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
