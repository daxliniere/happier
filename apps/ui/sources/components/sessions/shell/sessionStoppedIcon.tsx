import * as React from 'react';
import Svg, { Polygon } from 'react-native-svg';

const STOP_SIGN_POINTS = '7.5,1 16.5,1 23,7.5 23,16.5 16.5,23 7.5,23 1,16.5 1,7.5';

export function StoppedSessionIcon(props: Readonly<{ size: number; color: string }>) {
    return (
        <Svg width={props.size} height={props.size} viewBox="0 0 24 24">
            <Polygon points={STOP_SIGN_POINTS} fill={props.color} />
        </Svg>
    );
}
