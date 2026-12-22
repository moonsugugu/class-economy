import { Component } from 'react';
import { Canvas } from '@react-three/fiber';
import { WebGLRenderer } from 'three';

/**
 * 3D를 못 띄우는 기기에서도 나머지 화면이 살아 있게 하는 Canvas.
 * Canvas는 WebGL 준비를 비동기로 해서 그 실패는 에러 경계에 잡히지 않아요.
 * 그래서 렌더러를 여기서 직접 만들어 실패를 알아채고, 장면 안에서 난 오류는 에러 경계로 잡습니다.
 */
export default class SafeCanvas extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  createRenderer = (defaults) => {
    try {
      return new WebGLRenderer({ ...defaults, ...this.props.gl });
    } catch (error) {
      this.setState({ failed: true });
      throw error;
    }
  };

  render() {
    const { fallback = null, ...props } = this.props;
    return this.state.failed ? fallback : <Canvas {...props} gl={this.createRenderer} />;
  }
}
